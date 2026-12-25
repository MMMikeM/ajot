import { and, eq, getColumns, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { keyAfter } from "@newtab-todo/shared/sort-order";
import { keptSortOrder } from "./sort-key";
import { createInsertSchema, createSelectSchema, createUpdateSchema } from "drizzle-orm/zod";
import { z } from "@hono/zod-openapi";
import { db, inTransaction } from "./client";
import { categories, taskAccess, tasks } from "./schema";
import * as taskShareRepo from "./task-share.repo";
import * as userRepo from "./user.repo";
import * as taskEventRepo from "./task-event.repo";
import * as notificationQueueRepo from "./notification-queue.repo";
import { IdTakenError, NotFoundError, StaleUpdateError } from "./errors";
import { isDueDate, isoDatetime } from "@newtab-todo/shared/iso-schema";
import { now, stampAfter } from "@newtab-todo/shared/iso";
import { MAX_SHORT, MAX_TEXT, MAX_TITLE } from "@newtab-todo/shared/field-limits";
import { limited, limitedId } from "./field-limits";
import { notAfterNow, stampsNotAfterNow } from "./stamps";

export type Insert = typeof tasks.$inferInsert;
type Task = z.infer<typeof responseSchema>;

export const responseSchema = createSelectSchema(tasks).omit({
  live: true,
  topLevel: true,
  hasParent: true,
});

// These only hold the database's rules about subtasks, so no read or write sends them
const hidden = { live: false, topLevel: false, hasParent: false } as const;
const {
  live: _live,
  topLevel: _topLevel,
  hasParent: _hasParent,
  ...sentColumns
} = getColumns(tasks);

export const listItemSchema = responseSchema.extend({
  subtasks: z.array(responseSchema),
  shares: z.array(taskShareRepo.responseSchema.extend({ sharedWithUser: userRepo.handleSchema })),
  assignee: userRepo.handleSchema.nullable(),
  sentBy: userRepo.nameSchema.nullable(),
});

const listItemWith = {
  subtasks: { where: { deletedAt: { isNull: true } }, columns: hidden },
  shares: { with: taskShareRepo.withSharedWithUser },
  assignee: { columns: userRepo.handleColumns },
  sentBy: { columns: userRepo.nameColumns },
} as const;
const limitedFields = {
  id: limitedId,
  userId: limitedId,
  categoryId: limitedId,
  assigneeId: limitedId,
  parentId: limitedId,
  title: limited("A task's title", MAX_TITLE),
  description: limited("A task's description", MAX_TEXT),
  dueDate: (schema: z.ZodString) =>
    schema.refine(isDueDate, "That due date isn't a real date. Choose another."),
  editedAt: limited("An edit's time", MAX_SHORT),
  completedAt: limited("A completion's time", MAX_SHORT),
};
export const insertSchema = createInsertSchema(tasks, {
  ...limitedFields,
  createdAt: isoDatetime,
  updatedAt: isoDatetime,
})
  .required({ id: true, createdAt: true, updatedAt: true })
  .omit({ deletedAt: true, sentById: true });
// The fields a client may change, so a column added later isn't editable until it's listed. Its
// owner and parent are fixed: a task taken, planted in someone's Inbox or hung under theirs
// would be theirs. Deleting goes through DELETE; an update can only bring a deleted task back.
export const updateSchema = createUpdateSchema(tasks, {
  ...limitedFields,
  updatedAt: isoDatetime,
})
  .pick({
    id: true,
    updatedAt: true,
    title: true,
    description: true,
    status: true,
    dueDate: true,
    sortOrder: true,
    categoryId: true,
    assigneeId: true,
    editedAt: true,
    completedAt: true,
  })
  .required({ id: true, updatedAt: true })
  .extend({ deletedAt: z.null().optional() })
  .strict();

export const list = async (userId: string) =>
  db.query.tasks.findMany({
    where: {
      deletedAt: { isNull: true },
      RAW: (task) =>
        inArray(
          task.id,
          db
            .select({ id: taskAccess.taskId })
            .from(taskAccess)
            .where(eq(taskAccess.userId, userId)),
        ),
    },
    columns: hidden,
    with: listItemWith,
    orderBy: { sortOrder: "asc", createdAt: "asc" },
  });

/** A row per way in. */
export const accessTo = async (taskIds: string[]) =>
  taskIds.length === 0
    ? []
    : db.select().from(taskAccess).where(inArray(taskAccess.taskId, taskIds));

export type AccessRow = Awaited<ReturnType<typeof accessTo>>[number];

// Filtered on the view's task_id, so each branch of task_access is an index lookup
const withAccessWhere = (where: SQL | undefined) =>
  db
    .select({
      task: sentColumns,
      taskId: taskAccess.taskId,
      userId: taskAccess.userId,
      canEdit: taskAccess.canEdit,
      canDelete: taskAccess.canDelete,
    })
    .from(taskAccess)
    .innerJoin(tasks, eq(tasks.id, taskAccess.taskId))
    .where(where);

export const findWithAccess = async (id: string, { deleted = false } = {}) => {
  const rows = await withAccessWhere(
    deleted ? eq(taskAccess.taskId, id) : and(eq(taskAccess.taskId, id), isNull(tasks.deletedAt)),
  );
  return { task: rows.at(0)?.task, access: rows.map(({ task: _task, ...access }) => access) };
};

export type WithAccess = Awaited<ReturnType<typeof findWithAccess>>;

/** Live tasks only, keyed by id; one nobody can reach has no entry. */
export const findAllWithAccess = async (ids: string[]) => {
  const found = new Map<
    string,
    { task: NonNullable<WithAccess["task"]>; access: WithAccess["access"] }
  >();
  if (ids.length === 0) return found;
  const rows = await withAccessWhere(and(inArray(taskAccess.taskId, ids), isNull(tasks.deletedAt)));
  for (const { task, ...access } of rows) {
    const entry = found.get(task.id) ?? { task, access: [] };
    entry.access.push(access);
    found.set(task.id, entry);
  }
  return found;
};

// The stamps a client sends that later writes compare against
const STAMPS = ["updatedAt", "editedAt", "completedAt"] as const;

// A retried insert gets the stored row back unchanged: the no-op update lets RETURNING yield it.
// Deleted stays deleted: a create retried after the delete mustn't bring it back (Undo restores
// through `restore`). An id someone else's task already has updates nothing, so it returns nothing.
export const insert = async (data: Insert, by: string) =>
  inTransaction(async (tx) => {
    const [row] = await tx
      .insert(tasks)
      .values({ ...stampsNotAfterNow(data, [...STAMPS]), sortOrder: keptSortOrder(data.sortOrder) })
      .onConflictDoUpdate({
        target: tasks.id,
        set: { updatedAt: sql`${tasks.updatedAt}` },
        setWhere: eq(tasks.userId, data.userId),
      })
      .returning(sentColumns);
    if (!row) throw new IdTakenError("task", data.id);
    await taskEventRepo.record(tx, [
      { ...taskEventRepo.placeOf(row), userId: by, kind: "created", at: row.createdAt },
    ]);
    // A retry of a create that's since been deleted has nothing to remind about
    if (row.dueDate && !row.deletedAt)
      await notificationQueueRepo.scheduleFirstReminder(row.id, tx);
    return row;
  });

// A task sent to someone, which they own. Any id already taken is a conflict, so the sender never
// gets back a task of the recipient's; the extension's menu, which retries a send with the same id,
// takes that conflict as its earlier try having landed.
export const insertSent = async (data: Insert, by: string) =>
  inTransaction(async (tx) => {
    const [row] = await tx
      .insert(tasks)
      .values(stampsNotAfterNow(data, [...STAMPS]))
      .onConflictDoNothing()
      .returning(sentColumns);
    if (!row) throw new IdTakenError("task", data.id);
    await taskEventRepo.record(tx, [
      { taskId: row.id, userId: by, kind: "sent", aboutUserId: row.userId, at: row.createdAt },
    ]);
    return row;
  });

type Edit = Omit<z.output<typeof updateSchema>, "id" | "updatedAt" | "deletedAt">;

type ChangedSince = Awaited<ReturnType<typeof taskEventRepo.changedSince>>;

/**
 * What an edit made at `at` changes on a task as it is now. One newer than the task applies whole;
 * an older one leaves each field in `changedSince` as whoever changed it last has it. With nothing
 * left to save it's undefined, or empty if the task already holds something the edit asks for, as
 * when an edit is sent again after its answer was lost.
 */
const changesTo = (
  task: Task,
  { editedAt, completedAt, ...fields }: Edit,
  at: string,
  changedSince: ChangedSince,
): Partial<Insert> | undefined => {
  const isOlder = task.updatedAt >= at;
  if (isOlder && task.deletedAt) return undefined;
  const changed = changedSince.get(task.id);
  const sent = (Object.keys(fields) as (keyof typeof fields)[]).filter(
    (field) => fields[field] !== undefined,
  );
  const kept = sent.filter((field) => !changed?.has(field));
  if (isOlder && kept.length === 0)
    return sent.some((field) => fields[field] === task[field]) ? {} : undefined;
  return {
    ...Object.fromEntries(kept.map((field) => [field, fields[field]])),
    // A completion's time says when its status was set, so neither is saved without the other
    ...(completedAt !== undefined && !changed?.has("status") && { completedAt }),
    // Only forward: a note or a later edit may have moved it past this one
    ...(editedAt && !(task.editedAt && task.editedAt > editedAt) && { editedAt }),
    updatedAt: stampAfter(task.updatedAt, at),
  };
};

/** Each task's own changes, in one statement for all of them. */
const setEach = (changes: Map<string, Partial<Insert>>) => {
  const columns = new Set(
    [...changes.values()].flatMap((own) => Object.keys(own) as (keyof typeof sentColumns)[]),
  );
  return Object.fromEntries(
    [...columns].map((column) => {
      const cases = [...changes].flatMap(([id, own]) =>
        column in own ? [sql`WHEN ${id} THEN ${own[column]}`] : [],
      );
      return [column, sql`CASE ${tasks.id} ${sql.join(cases, sql` `)} ELSE ${tasks[column]} END`];
    }),
  );
};

export const update = async (id: string, updatedAt: string, fields: Edit, by: string) => {
  const [row] = await updateAll([id], updatedAt, fields, by);
  if (!row) throw new StaleUpdateError("task", id);
  return row;
};

/**
 * In no particular order, each task as it is now, leaving out those gone and those on which
 * nothing of the edit could be saved (`changesTo`).
 */
export const updateAll = async (ids: string[], updatedAt: string, fields: Edit, by: string) => {
  if (ids.length === 0) return [];
  const at = notAfterNow(updatedAt);
  const edit = {
    ...stampsNotAfterNow(fields, ["editedAt", "completedAt"]),
    sortOrder: keptSortOrder(fields.sortOrder),
  };
  return inTransaction(async (tx) => {
    const before = await tx.query.tasks.findMany({
      where: { id: { in: ids } },
      columns: hidden,
    });
    const changedSince = await taskEventRepo.changedSince(
      tx,
      before.filter((task) => task.updatedAt >= at).map((task) => task.id),
      at,
    );
    const unchanged: Task[] = [];
    const changes = new Map<string, Partial<Insert>>();
    for (const task of before) {
      const own = changesTo(task, edit, at, changedSince);
      if (!own) continue;
      if (Object.keys(own).length === 0) unchanged.push(task);
      else changes.set(task.id, own);
    }
    if (changes.size === 0) return unchanged;

    const after = await tx
      .update(tasks)
      .set(setEach(changes))
      .where(inArray(tasks.id, [...changes.keys()]))
      .returning(sentColumns);
    await taskEventRepo.recordChanges(tx, before, after, by, at);
    const dueBefore = new Map(before.map((task) => [task.id, task.dueDate]));
    // Re-picking the date a reminder already went out for would send it again
    const redated = after.filter((task) => task.dueDate !== dueBefore.get(task.id));
    const idsOf = (rows: Task[]) => rows.map((task) => task.id);
    await notificationQueueRepo.scheduleReminders(idsOf(redated.filter((t) => t.dueDate)), tx);
    await notificationQueueRepo.cancelReminders(idsOf(redated.filter((t) => !t.dueDate)), tx);
    return [...unchanged, ...after];
  });
};

// Leaves updatedAt, the sync clock, alone: a note or subtask changing must not beat a pending
// edit to the task itself. Undefined when the task was already edited later than `at`.
export const markEdited = async (id: string, editedAt: string) => {
  const at = notAfterNow(editedAt);
  const [row] = await db
    .update(tasks)
    .set({ editedAt: at })
    .where(
      and(
        eq(tasks.id, id),
        isNull(tasks.deletedAt),
        or(isNull(tasks.editedAt), lt(tasks.editedAt, at)),
      ),
    )
    .returning(sentColumns);
  return row;
};

// After every top-level task the user can see, shared ones included, where the app puts a task
// they add themselves
export const nextSortOrder = async (userId: string) => {
  const last = await db.query.tasks.findFirst({
    where: {
      parentId: { isNull: true },
      deletedAt: { isNull: true },
      sortOrder: { isNotNull: true },
      RAW: (task) =>
        inArray(
          task.id,
          db
            .select({ id: taskAccess.taskId })
            .from(taskAccess)
            .where(eq(taskAccess.userId, userId)),
        ),
    },
    columns: { sortOrder: true },
    orderBy: { sortOrder: "desc" },
  });
  return keyAfter([last?.sortOrder]);
};

// Bumping updatedAt makes the delete win over older offline edits
export const remove = async (id: string, by: string) =>
  inTransaction(async (tx) => {
    const at = now();
    const rows = await tx
      .update(tasks)
      .set({ deletedAt: at, updatedAt: at })
      .where(and(or(eq(tasks.id, id), eq(tasks.parentId, id)), isNull(tasks.deletedAt)))
      .returning(sentColumns);
    const task = rows.find((row) => row.id === id);
    if (!task) throw new NotFoundError("task", id);
    await taskEventRepo.record(
      tx,
      rows.map((row) => ({ ...taskEventRepo.placeOf(row), userId: by, kind: "deleted", at })),
    );
    return { task, subtaskIds: rows.filter((row) => row.id !== id).map((row) => row.id) };
  });

// Null when the task's list has been deleted since, so the task comes back in the Inbox
const liveCategoryId = sql<string | null>`(select ${categories.id} from ${categories}
  where ${categories.id} = ${tasks.categoryId} and ${categories.deletedAt} is null)`;

/**
 * Skips update's stale check: the delete was stamped by the server's clock and the restore by the
 * device's, and a restore always comes after the delete it undoes.
 */
export const restore = async (id: string, updatedAt: string, by: string) =>
  inTransaction(async (tx) => {
    const before = await taskEventRepo.snapshotsOf(tx, [id]);
    const after = await tx
      .update(tasks)
      .set({
        deletedAt: null,
        categoryId: liveCategoryId,
        updatedAt: sql`max(${tasks.updatedAt}, ${notAfterNow(updatedAt)})`,
      })
      .where(eq(tasks.id, id))
      .returning(sentColumns);
    const [row] = after;
    if (!row) throw new NotFoundError("task", id);
    await taskEventRepo.recordChanges(tx, before, after, by, now());
    return row;
  });

export const findListItem = async (id: string) => {
  const row = await db.query.tasks.findFirst({
    where: { id, deletedAt: { isNull: true } },
    columns: hidden,
    with: listItemWith,
  });
  if (!row) throw new NotFoundError("task", id);
  return row;
};

export const findListItems = async (ids: string[]) => {
  if (ids.length === 0) return [];
  return db.query.tasks.findMany({
    where: { id: { in: ids }, deletedAt: { isNull: true } },
    columns: hidden,
    with: listItemWith,
  });
};

export type TaskWithRelations = Awaited<ReturnType<typeof list>>[number];

export const findOverdue = async (beforeDate: string) =>
  db.query.tasks.findMany({
    where: {
      dueDate: { lt: beforeDate },
      status: { in: ["todo", "in_progress"] },
      deletedAt: { isNull: true },
    },
    columns: { id: true, title: true, dueDate: true, userId: true },
  });
