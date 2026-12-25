import { nanoid } from "nanoid";
import { keyAfter } from "@newtab-todo/shared/sort-order";
import { getCurrentUserId } from "~/lib/auth/current-user";
import { now } from "~/lib/utils";
import { tasksCollection } from "~/lib/db/collections";
import { createOfflineTransaction } from "~/lib/db/offline";
import { newShare } from "~/lib/db/share-task";
import type { Taggable, Task } from "~/lib/types";

/**
 * Undefined before the tasks have loaded, when the end of the list isn't known: sent without a key,
 * the server puts the task there. A subtask's siblings are on screen with the task it's added to.
 */
const lastSortKey = (parentId: string | null) => {
  if (!parentId && !tasksCollection.isReady()) return undefined;
  const siblings = [...tasksCollection.state.values()].filter((t) => t.parentId === parentId);
  return keyAfter(siblings.map((t) => t.sortOrder));
};

/** Queued as it's called, so it's kept however soon the page closes. Returns the new task's id. */
export const addTask = (
  title: string,
  categoryId?: string | null,
  parentId?: string | null,
  description: string | null = null,
  id = nanoid(),
  shareWith: readonly Taggable[] = [],
) => {
  // A page that opens straight into an add has nothing reading the tasks yet; the saved ones load
  // as this returns
  tasksCollection.startSyncImmediate();

  const timestamp = now();
  const tx = createOfflineTransaction({ mutationFnName: "syncTasks" });
  tx.mutate(() =>
    tasksCollection.insert({
      id,
      userId: getCurrentUserId(),
      categoryId: parentId ? null : (categoryId ?? null),
      assigneeId: null,
      sentById: null,
      parentId: parentId ?? null,
      title,
      status: "todo",
      description,
      dueDate: null,
      sortOrder: lastSortKey(parentId ?? null) as Task["sortOrder"],
      createdAt: timestamp,
      updatedAt: timestamp,
      editedAt: null,
      completedAt: null,
      deletedAt: null,
      subtasks: [],
      // Sent with the task, so it arrives shared, offline too. The server keeps these ids
      shares: shareWith.map((person) => newShare(id, person, timestamp)),
      assignee: null,
      sentBy: null,
    }),
  );
  return id;
};
