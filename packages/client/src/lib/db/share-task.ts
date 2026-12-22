import { tasksCollection } from "~/lib/db/collections";
import {
  createOfflineTransaction,
  type ShareTaskMetadata,
  type UnshareTaskMetadata,
} from "~/lib/db/offline";
import type { Taggable, Task } from "~/lib/types";
import { now } from "~/lib/utils";

type Share = Task["shares"][number];

/** A share as this device shows it until the server has it, which keeps its id. */
export const newShare = (
  taskId: string,
  { id, name, username }: Taggable,
  createdAt: string,
): Share => ({
  id: crypto.randomUUID(),
  taskId,
  sharedWithUserId: id,
  categoryId: null,
  permission: "edit",
  createdAt,
  updatedAt: createdAt,
  sharedWithUser: { id, name, username },
});

/**
 * Queued behind the task's own add, which the server must have first. Returns the transaction,
 * whose `when("settled")` rejects with the server's reason if it refuses.
 */
export const shareTask = (taskId: string, person: Taggable) => {
  console.log(`[mutation] shareTask task=${taskId} with=${person.id}`);
  const share = newShare(taskId, person, now());
  const tx = createOfflineTransaction({
    mutationFnName: "shareTask",
    metadata: {
      id: share.id,
      taskId,
      username: person.username,
      permission: share.permission,
    } satisfies ShareTaskMetadata,
  });
  return tx.mutate(() =>
    tasksCollection.update(taskId, (draft) => {
      draft.shares = [...draft.shares, share];
    }),
  );
};

/** Returns the transaction, as `shareTask` does. */
export const unshareTask = (taskId: string, shareId: string) => {
  console.log(`[mutation] unshareTask task=${taskId} share=${shareId}`);
  const tx = createOfflineTransaction({
    mutationFnName: "unshareTask",
    metadata: { id: shareId } satisfies UnshareTaskMetadata,
  });
  return tx.mutate(() =>
    tasksCollection.update(taskId, (draft) => {
      draft.shares = draft.shares.filter((share) => share.id !== shareId);
    }),
  );
};
