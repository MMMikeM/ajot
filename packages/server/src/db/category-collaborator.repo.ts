import { and, eq, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { inTransaction, type Transaction } from "./client";
import { categoryCollaborators, removedCollaborators, tasks, taskShares } from "./schema";
import { NotFoundError } from "./errors";
import { now } from "@newtab-todo/shared/iso";
import * as reachRepo from "./reach.repo";
import * as taskEventRepo from "./task-event.repo";
import { undoableSince } from "./undo-window";

type Membership = { categoryId: string; userId: string };

type Leaving = Membership & { movedTaskIds: string[]; unfiledTaskIds: string[] };

/**
 * Adding someone afresh drops the Undo of their removal, which would move their tasks again. An
 * add sent again after a lost answer changes nothing, even if they've been removed since: that
 * record still has the id the add gave them.
 */
export const add = async ({ id, categoryId, userId }: Membership & { id: string }) =>
  inTransaction(async (tx) => {
    const before = await reachRepo.read({ listIds: [categoryId] }, tx);
    const removedSince = await tx.query.removedCollaborators.findFirst({
      where: { id, categoryId, userId },
      columns: { id: true },
    });
    if (removedSince) return { before, added: undefined };
    const [added] = await tx
      .insert(categoryCollaborators)
      .values({ id, categoryId, userId })
      .onConflictDoNothing()
      .returning();
    if (added)
      await tx
        .delete(removedCollaborators)
        .where(
          and(
            eq(removedCollaborators.categoryId, categoryId),
            eq(removedCollaborators.userId, userId),
          ),
        );
    return { before, added };
  });

/**
 * Whoever leaves a list can't see it any more, so their tasks in it go to their Inbox, hidden ones
 * too so restoring one doesn't put it back there, and their shares filed there are unfiled.
 */
export const leave = async (
  tx: Transaction,
  memberships: Membership[],
  by: string,
): Promise<Leaving[]> => {
  if (memberships.length === 0) return [];
  const theirTasks = await tx.query.tasks.findMany({
    where: { OR: memberships.map(({ categoryId, userId }) => ({ categoryId, userId })) },
    columns: { id: true, categoryId: true, userId: true },
  });
  const theirShares = await tx.query.taskShares.findMany({
    where: {
      OR: memberships.map(({ categoryId, userId }) => ({ categoryId, sharedWithUserId: userId })),
    },
    columns: { id: true, taskId: true, categoryId: true, sharedWithUserId: true },
  });
  const at = now();
  const theirTaskIds = theirTasks.map((t) => t.id);
  if (theirTasks.length > 0)
    await taskEventRepo.tracking(tx, theirTaskIds, by, at, () =>
      tx
        .update(tasks)
        .set({ categoryId: null, updatedAt: at })
        .where(inArray(tasks.id, theirTaskIds)),
    );
  if (theirShares.length > 0)
    await tx
      .update(taskShares)
      .set({ categoryId: null })
      .where(
        inArray(
          taskShares.id,
          theirShares.map((s) => s.id),
        ),
      );
  return memberships.map((m) => ({
    ...m,
    movedTaskIds: theirTasks
      .filter((t) => t.categoryId === m.categoryId && t.userId === m.userId)
      .map((t) => t.id),
    unfiledTaskIds: theirShares
      .filter((s) => s.categoryId === m.categoryId && s.sharedWithUserId === m.userId)
      .map((s) => s.taskId),
  }));
};

// Each row's own list, in one statement for all of them
const listFor = (cases: { when: SQL | undefined; categoryId: string }[]) =>
  sql`CASE ${sql.join(
    cases.map(({ when, categoryId }) => sql`WHEN ${when} THEN ${categoryId}`),
    sql` `,
  )} END`;

/**
 * A task or share changed since leave stays where it went: moved back only from the Inbox,
 * refiled only if still unfiled.
 */
export const rejoin = async (tx: Transaction, leavings: Leaving[], by: string) => {
  const moved = leavings.flatMap((l) => l.movedTaskIds.map((id) => ({ ...l, id })));
  const at = now();
  const unfiled = leavings.flatMap((l) => l.unfiledTaskIds.map((taskId) => ({ ...l, taskId })));
  const movedIds = moved.map((m) => m.id);
  const movedBack =
    moved.length > 0
      ? await taskEventRepo.tracking(tx, movedIds, by, at, () =>
          tx
            .update(tasks)
            .set({
              categoryId: listFor(moved.map((m) => ({ ...m, when: eq(tasks.id, m.id) }))),
              updatedAt: at,
            })
            .where(and(inArray(tasks.id, movedIds), isNull(tasks.categoryId)))
            .returning({ id: tasks.id }),
        )
      : [];
  const isTheirs = (s: (typeof unfiled)[number]) =>
    and(eq(taskShares.taskId, s.taskId), eq(taskShares.sharedWithUserId, s.userId));
  const refiled =
    unfiled.length > 0
      ? await tx
          .update(taskShares)
          .set({ categoryId: listFor(unfiled.map((s) => ({ ...s, when: isTheirs(s) }))) })
          .where(and(or(...unfiled.map(isTheirs)), isNull(taskShares.categoryId)))
          .returning({ taskId: taskShares.taskId })
      : [];
  return [...movedBack.map((t) => t.id), ...refiled.map((s) => s.taskId)];
};

/**
 * `keepForUndo` only for the owner removing someone, since Undo putting a leaver's tasks back
 * would undo their own choice.
 */
export const remove = async (
  categoryId: string,
  userId: string,
  by: string,
  { keepForUndo = false } = {},
) =>
  inTransaction(async (tx) => {
    const before = await reachRepo.read({ listIds: [categoryId] }, tx);
    const [row] = await tx
      .delete(categoryCollaborators)
      .where(
        and(
          eq(categoryCollaborators.categoryId, categoryId),
          eq(categoryCollaborators.userId, userId),
        ),
      )
      .returning();
    if (!row) throw new NotFoundError("category collaborator");
    const [left] = await leave(tx, [row], by);
    if (keepForUndo) {
      const record = {
        id: row.id,
        addedAt: row.addedAt,
        movedTaskIds: left!.movedTaskIds,
        unfiledTaskIds: left!.unfiledTaskIds,
        removedAt: now(),
      };
      await tx
        .delete(removedCollaborators)
        .where(lt(removedCollaborators.removedAt, undoableSince()));
      await tx
        .insert(removedCollaborators)
        .values({ ...record, categoryId, userId })
        .onConflictDoUpdate({
          target: [removedCollaborators.categoryId, removedCollaborators.userId],
          set: record,
        });
    }
    return { before, left: left! };
  });

/** A replay after a lost response finds them already back and changes nothing. */
export const restore = async (categoryId: string, userId: string, by: string) =>
  inTransaction(async (tx) => {
    const record = await tx.query.removedCollaborators.findFirst({
      where: { categoryId, userId, removedAt: { gte: undoableSince() } },
    });
    if (!record) {
      const member = await tx.query.categoryCollaborators.findFirst({
        where: { categoryId, userId },
        columns: { id: true },
      });
      if (!member) throw new NotFoundError("removed collaborator");
      return { before: await reachRepo.read({}, tx), changed: [] };
    }
    const leaving = {
      categoryId,
      userId,
      movedTaskIds: record.movedTaskIds,
      unfiledTaskIds: record.unfiledTaskIds,
    };
    const before = await reachRepo.read(
      { listIds: [categoryId], taskIds: [...record.movedTaskIds, ...record.unfiledTaskIds] },
      tx,
    );
    await tx
      .insert(categoryCollaborators)
      .values({ id: record.id, categoryId, userId, addedAt: record.addedAt })
      .onConflictDoNothing();
    const changed = await rejoin(tx, [leaving], by);
    await tx.delete(removedCollaborators).where(eq(removedCollaborators.id, record.id));
    return { before, changed };
  });
