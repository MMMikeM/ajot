import { z } from "@hono/zod-openapi";
import { createSelectSchema } from "drizzle-orm/zod";
import { db, type Transaction } from "./client";
import { taskEvents, type tasks } from "./schema";
import * as userRepo from "./user.repo";

export type Insert = typeof taskEvents.$inferInsert;

type Task = typeof tasks.$inferSelect;

/** A subtask's events are its parent's history, naming the subtask. */
export const placeOf = (task: Pick<Task, "id" | "parentId">) =>
  task.parentId
    ? { taskId: task.parentId, subtaskId: task.id }
    : { taskId: task.id, subtaskId: null };

/** A retried add's `created` or `sent` is already there, and is left as it is. */
export const record = async (tx: Transaction, events: Insert[]) => {
  if (events.length === 0) return;
  await tx.insert(taskEvents).values(events).onConflictDoNothing();
};

const FIELDS = ["title", "description", "status", "dueDate", "assigneeId", "categoryId"] as const;

const snapshotColumns = {
  id: true,
  parentId: true,
  deletedAt: true,
  ...Object.fromEntries(FIELDS.map((field) => [field, true])),
} as Record<"id" | "parentId" | "deletedAt" | (typeof FIELDS)[number], true>;

type Snapshot = Pick<Task, keyof typeof snapshotColumns>;

const snapshotsOf = (tx: Transaction, ids: string[]) =>
  tx.query.tasks.findMany({ where: { id: { in: ids } }, columns: snapshotColumns });

export const between = (
  before: Snapshot[],
  after: Snapshot[],
  by: string,
  at: string,
): Insert[] => {
  const was = new Map(before.map((task) => [task.id, task]));
  return after.flatMap((task) => {
    const then = was.get(task.id);
    if (!then) return [];
    const base = { ...placeOf(task), userId: by, at };
    const events: Insert[] = FIELDS.filter((field) => then[field] !== task[field]).map((field) => ({
      ...base,
      kind: "changed",
      field,
      before: then[field],
      after: task[field],
    }));
    if (!then.deletedAt && task.deletedAt) events.push({ ...base, kind: "deleted" });
    if (then.deletedAt && !task.deletedAt) events.push({ ...base, kind: "restored" });
    return events;
  });
};

/**
 * Runs a write to tasks and records what it changed in each of `ids`, read before and after it in
 * its transaction, so a stale or repeated write records nothing.
 */
export const tracking = async <T>(
  tx: Transaction,
  ids: string[],
  by: string,
  at: string,
  write: () => Promise<T>,
) => {
  if (ids.length === 0) return write();
  const before = await snapshotsOf(tx, ids);
  const result = await write();
  await record(tx, between(before, await snapshotsOf(tx, ids), by, at));
  return result;
};

export const PAGE_SIZE = 100;

const { onTopLevel: _onTopLevel, ...sentFields } = createSelectSchema(taskEvents).shape;

export const responseSchema = z.object({
  ...sentFields,
  user: userRepo.handleSchema.nullable(),
  aboutUser: userRepo.handleSchema.nullable(),
});

export const pageSchema = z.object({
  events: z.array(responseSchema),
  /** Pass as `before` for the page after this one; null on the last. */
  next: z.string().nullable(),
});

const cursorOf = ({ at, id }: { at: string; id: number }) => `${at}~${id}`;

const afterCursor = (cursor: string | undefined) => {
  if (!cursor) return {};
  const [at = "", id = ""] = cursor.split("~");
  return { OR: [{ at: { lt: at } }, { at, id: { lt: Number(id) } }] };
};

/** Newest first. A subtask's is its own events; a task's has its subtasks' too. */
export const page = async (task: Pick<Task, "id" | "parentId">, before?: string) => {
  const rows = await db.query.taskEvents.findMany({
    where: {
      ...(task.parentId ? { taskId: task.parentId, subtaskId: task.id } : { taskId: task.id }),
      ...afterCursor(before),
    },
    columns: { onTopLevel: false },
    with: {
      user: { columns: userRepo.handleColumns },
      aboutUser: { columns: userRepo.handleColumns },
    },
    orderBy: { at: "desc", id: "desc" },
    limit: PAGE_SIZE + 1,
  });
  const events = rows.slice(0, PAGE_SIZE);
  const last = events.at(-1);
  return { events, next: rows.length > PAGE_SIZE && last ? cursorOf(last) : null };
};
