import { categoriesCollection, tasksCollection } from "~/lib/db/collections";
import { withoutVirtualFields } from "~/lib/db/hooks";
import {
  createOfflineTransaction,
  type ListLeavingMetadata,
  type ListMemberMetadata,
} from "~/lib/db/offline";
import { getCurrentUserId } from "~/lib/auth/current-user";
import { tasksLeaving, withMember, withoutMember, type ListMember } from "~/lib/list-members";
import { categoriesById } from "~/lib/task-holders";
import type { Task } from "~/lib/types";
import { now } from "~/lib/utils";

type LeavingTasks = ReturnType<typeof tasksLeaving>;

const tasksLeavingWith = (listId: string, leaverId: string) =>
  tasksLeaving(
    [...tasksCollection.state.values()],
    categoriesById([...categoriesCollection.state.values()]),
    { listId, leaverId, viewerId: getCurrentUserId() },
  );

const setTaskList = (taskId: string, listId: string | null) =>
  tasksCollection.update(taskId, (draft) => {
    draft.categoryId = listId;
  });

const takeOut = ({ gone, moved }: LeavingTasks) => {
  if (gone.length > 0) tasksCollection.delete(gone.map((task) => task.id));
  for (const { id } of moved) setTaskList(id, null);
};

const showMember = (member: ListMember) =>
  categoriesCollection.update(member.categoryId, (draft) => {
    draft.collaborators = withMember(draft.collaborators, member);
  });

/** Someone in a list as this device shows them until the server has them, under the same id. */
export const newMember = (listId: string, user: ListMember["user"]): ListMember => ({
  id: crypto.randomUUID(),
  categoryId: listId,
  userId: user.id,
  addedAt: now(),
  user,
});

/**
 * Queued behind the list's own add, which the server must have first. Returns the transaction, for
 * `onRefused`.
 */
export const shareList = (member: ListMember) => {
  console.log(`[mutation] shareList list=${member.categoryId} with=${member.userId}`);
  const tx = createOfflineTransaction({
    mutationFnName: "shareList",
    metadata: { member } satisfies ListMemberMetadata,
  });
  return tx.mutate(() => showMember(member));
};

// The server kept what the removal moved, so this only shows it again until the restore lands
const restoreMember = (member: ListMember, { gone, moved }: LeavingTasks) => {
  console.log(`[mutation] restoreListMember list=${member.categoryId} user=${member.userId}`);
  const tx = createOfflineTransaction({
    mutationFnName: "restoreListMember",
    metadata: { member } satisfies ListMemberMetadata,
  });
  return tx.mutate(() => {
    // Deleted before Undo was pressed, so there's no list to bring them back to
    if (!categoriesCollection.has(member.categoryId)) return;
    showMember(member);
    for (const task of gone)
      if (!tasksCollection.has(task.id)) tasksCollection.insert(withoutVirtualFields(task));
    // As on the server, one filed elsewhere since stays there
    for (const { id } of moved)
      if (tasksCollection.get(id)?.categoryId === null) setTaskList(id, member.categoryId);
  });
};

/** For the list's owner. Its Undo queues behind it and puts back their tasks too. */
export const unshareList = (member: ListMember) => {
  const { categoryId, userId } = member;
  console.log(`[mutation] unshareList list=${categoryId} user=${userId}`);
  const leaving = tasksLeavingWith(categoryId, userId);
  const tx = createOfflineTransaction({
    mutationFnName: "leaveList",
    metadata: { categoryId, userId } satisfies ListLeavingMetadata,
  });
  const transaction = tx.mutate(() => {
    // Shared with no one once it's gone, so there's nothing to send
    if (!categoriesCollection.has(categoryId)) return;
    categoriesCollection.update(categoryId, (draft) => {
      draft.collaborators = withoutMember(draft.collaborators, userId);
    });
    takeOut(leaving);
  });
  return { transaction, undo: () => restoreMember(member, leaving) };
};

/** Your own tasks in it go to your Inbox, and so do those shared with you that you'd filed there. */
export const leaveList = (listId: string) => {
  console.log(`[mutation] leaveList list=${listId}`);
  const userId = getCurrentUserId();
  const leaving = tasksLeavingWith(listId, userId);
  const goneIds = new Set(leaving.gone.map((task) => task.id));
  const isFiledThere = (share: Task["shares"][number]) =>
    share.sharedWithUserId === userId && share.categoryId === listId;
  const filed = [...tasksCollection.state.values()].filter(
    (task) => !goneIds.has(task.id) && task.shares.some(isFiledThere),
  );
  const tx = createOfflineTransaction({
    mutationFnName: "leaveList",
    metadata: { categoryId: listId, userId } satisfies ListLeavingMetadata,
  });
  return tx.mutate(() => {
    takeOut(leaving);
    for (const { id } of filed)
      tasksCollection.update(id, (draft) => {
        for (const share of draft.shares) if (isFiledThere(share)) share.categoryId = null;
      });
    if (categoriesCollection.has(listId)) categoriesCollection.delete(listId);
  });
};
