import { createId } from "@paralleldrive/cuid2";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { createSelectSchema } from "drizzle-orm/zod";
import { now } from "@newtab-todo/shared/iso";
import { db, inTransaction, type Transaction } from "./client";
import { taskShares, tasks } from "./schema";
import { InsertFailedError, NotFoundError } from "./errors";
import * as userRepo from "./user.repo";
import * as taskEventRepo from "./task-event.repo";

export type Insert = typeof taskShares.$inferInsert;

export const responseSchema = createSelectSchema(taskShares);

// A retried add mustn't undo a change made since, such as a share turned to view, so a share
// someone already has stays as it is. Returns only the shares it added. A share removed between an
// add and its retry comes back: the retry can't tell it from one that never landed.
export const insertNew = async (rows: Insert[], by: string, at: string) => {
  if (rows.length === 0) return [];
  return inTransaction(async (tx) => {
    const added = await tx.insert(taskShares).values(rows).onConflictDoNothing().returning();
    await recordShared(tx, added, by, "shared", at);
    return added;
  });
};

type Shared = Pick<typeof taskShares.$inferSelect, "taskId" | "sharedWithUserId">;

/** Shares are only ever on a top-level task, whose history is its own. */
export const recordShared = (
  tx: Transaction,
  shares: Shared[],
  by: string,
  kind: "shared" | "unshared",
  at: string = now(),
) =>
  taskEventRepo.record(
    tx,
    shares.map((share) => ({
      taskId: share.taskId,
      userId: by,
      kind,
      aboutUserId: share.sharedWithUserId,
      at,
    })),
  );

// A share they already have keeps its id; only a new permission changes it
export const insert = async (data: Insert, by: string) =>
  inTransaction(async (tx) => {
    const where = { taskId: data.taskId, sharedWithUserId: data.sharedWithUserId };
    const existing = await tx.query.taskShares.findFirst({ where });
    const [row] = await tx
      .insert(taskShares)
      // A retry sends the id its share already has, which the conflict target below doesn't cover
      .values(existing ? { ...data, id: createId() } : data)
      .onConflictDoUpdate({
        target: [taskShares.taskId, taskShares.sharedWithUserId],
        set: { permission: sql`excluded.permission` },
        setWhere: sql`${taskShares.permission} <> excluded.permission`,
      })
      .returning();
    if (!row) {
      if (!existing) throw new InsertFailedError("task share");
      return { share: existing, added: false, changed: false };
    }
    if (!existing) await recordShared(tx, [row], by, "shared");
    else
      await taskEventRepo.record(tx, [
        {
          taskId: row.taskId,
          userId: by,
          kind: "changed",
          field: "permission",
          before: existing.permission,
          after: row.permission,
          aboutUserId: row.sharedWithUserId,
          at: now(),
        },
      ]);
    return { share: row, added: !existing, changed: true };
  });

export const find = async (id: string) => {
  const row = await db.query.taskShares.findFirst({ where: { id } });
  if (!row) throw new NotFoundError("task share", id);
  return row;
};

export const remove = async (id: string, by: string) =>
  inTransaction(async (tx) => {
    const [row] = await tx.delete(taskShares).where(eq(taskShares.id, id)).returning();
    if (!row) throw new NotFoundError("task share", id);
    await recordShared(tx, [row], by, "unshared");
    return row;
  });

export const updateCategory = async (
  taskId: string,
  sharedWithUserId: string,
  categoryId: string | null,
) => {
  const [row] = await db
    .update(taskShares)
    .set({ categoryId })
    .where(
      and(
        eq(taskShares.taskId, taskId),
        eq(taskShares.sharedWithUserId, sharedWithUserId),
        inArray(
          taskShares.taskId,
          db
            .select({ id: tasks.id })
            .from(tasks)
            .where(and(eq(tasks.id, taskId), isNull(tasks.deletedAt))),
        ),
      ),
    )
    .returning();
  if (!row) throw new NotFoundError("task shared with you", taskId);
  return row;
};

export const withSharedWithUser = {
  sharedWithUser: { columns: userRepo.handleColumns },
} as const;

export const listForTasks = async (taskIds: string[]) => {
  if (taskIds.length === 0) return [];
  return db.query.tasks.findMany({
    where: { id: { in: taskIds }, deletedAt: { isNull: true } },
    columns: { id: true },
    with: { shares: { with: withSharedWithUser } },
  });
};
