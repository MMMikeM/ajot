import {
  NonRetriableError,
  type CreateOfflineTransactionOptions,
  type OfflineConfig,
} from "@tanstack/offline-transactions";
import {
  tasksCollection,
  categoriesCollection,
  notesCollection,
  contactsCollection,
  attachmentsCollection,
  messagesCollection,
  threadReadsCollection,
} from "~/lib/db/collections";
import { queryClient } from "~/lib/db/query-client";
import { clientSignedWith } from "~/lib/api";
import { errorOf } from "~/lib/api-client";
import { getAuthToken, subscribeAuthToken } from "~/lib/auth/token";
import { getCurrentUserId, getSignedInUserId } from "~/lib/auth/current-user";
import { createOutboxStorage } from "~/lib/db/outbox-storage";
import { claimRefusal, tellRefusal } from "~/lib/db/refused-edits";
import { SharedOutboxExecutor } from "~/lib/db/shared-outbox";
import { tabLeader } from "~/lib/db/tab-leader";
import { refetchLater, writeAccepted, writeDeleted } from "~/lib/db/synced-writes";
import { withMember, withoutMember, type ListMember } from "~/lib/list-members";
import type { CategoryTaskAction } from "~/lib/constants";
import type { Category, Task, ThreadRead } from "~/lib/types";
import type { ISODateString } from "@newtab-todo/shared/iso";
import type { Collection, Transaction } from "@tanstack/db";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- transaction mutation payloads are untyped
type AnyJson = any;

type Client = ReturnType<typeof clientSignedWith>;

interface ResourceEndpoint {
  $post: (opts: { json: AnyJson }) => Promise<Response>;
  $put: (opts: { json: AnyJson }) => Promise<Response>;
  $delete: (opts: { json: AnyJson }) => Promise<Response>;
}

const assertOk = async (res: Response): Promise<Response> => {
  if (res.ok) return res;
  // Keep the edit queued: it replays once the user signs in again.
  if (res.status === 401) throw new Error("Session expired");
  if (res.status >= 400 && res.status < 500)
    throw new NonRetriableError((await errorOf(res)) ?? "");
  throw new Error(`Server error ${res.status}`);
};

// A replay after a lost response finds the row already gone, which means the delete worked
const assertDeleted = (res: Response) => (res.status === 404 ? res : assertOk(res));

type PendingWrite = {
  type: string;
  modified: Record<string, unknown>;
  changes: Record<string, unknown>;
  key: string;
  collection: unknown;
};

const syncMutation =
  (
    name: string,
    endpointOf: (client: Client) => ResourceEndpoint,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- collections of any row type
    collection: Collection<any, any, any>,
    stripKeys: string[] = [],
  ) =>
  async (m: PendingWrite, client: Client) => {
    const endpoint = endpointOf(client);
    console.log(`[sync:${name}] ${m.type} key=${m.key}`);

    if (m.type === "insert") {
      const payload = { ...m.modified };
      for (const k of stripKeys) delete payload[k];
      // Tasks/categories/notes created offline carry a local device userId.
      // Always stamp with the current authenticated userId so the server FK passes.
      if ("userId" in payload) payload.userId = getCurrentUserId();
      console.log(`[sync:${name}] POST →`, payload);
      const res = await assertOk(await endpoint.$post({ json: payload }));
      const created = await res.json();
      console.log(`[sync:${name}] POST ← 200, writing to synced store`);
      // Over the row as sent: the response leaves out what a list reads with it (a task's shares
      // and subtasks), which only the stream's copy of the insert carries, and on a reconnect the
      // outbox sends before the stream is open again
      await collection.utils.writeUpsert({ ...m.modified, ...created } as never);
    } else if (m.type === "update") {
      const payload = { ...m.changes, id: m.key };
      console.log(`[sync:${name}] PUT →`, payload);
      const res = await assertOk(await endpoint.$put({ json: payload }));
      const updated = await res.json();
      console.log(`[sync:${name}] PUT ← 200, writing to synced store`);
      await writeAccepted({ type: "update", key: m.key, modified: updated, collection });
    } else if (m.type === "delete") {
      console.log(`[sync:${name}] DELETE → id=${m.key}`);
      await assertDeleted(await endpoint.$delete({ json: { id: m.key } }));
      console.log(`[sync:${name}] DELETE ← 200, removing from synced store`);
      await writeDeleted(collection, m.key);
    }

    console.log(
      `[sync:${name}] ${m.type} complete — synced store updated before optimistic removal`,
    );
  };

/** Who queued an edit, null when signed out: anyone who signs in next may send it. */
type AccountMetadata = { accountId?: string | null };

/** Every edit goes through here, so it's sent only by the account that made it. */
export const createOfflineTransaction = (options: CreateOfflineTransactionOptions) =>
  offline.createOfflineTransaction({
    ...options,
    metadata: { ...options.metadata, accountId: getSignedInUserId() } satisfies AccountMetadata,
  });

/**
 * For a caller that tells the person itself when the server refuses its edit: `tell` gets the
 * server's reason. Any other edit, and one whose page has closed since, gets a shared toast
 * (`refused-edits.ts`).
 */
export const onRefused = (transaction: Transaction, tell: (reason: unknown) => void) =>
  claimRefusal(
    transaction.id,
    transaction.when("settled").then(
      () => {},
      (reason: unknown) => {
        // No reason: rolled back with a refused edit to the same row, but still queued
        if (reason && canSend(transaction.metadata)) tell(reason);
      },
    ),
  );

const accountOf = (metadata: unknown) => (metadata as AccountMetadata | undefined)?.accountId;

const canSend = (metadata: unknown) => {
  const account = accountOf(metadata);
  return !account || account === getSignedInUserId();
};

// A retriable error (not NonRetriableError) keeps the transaction in the IDB outbox and holds the
// optimistic mutation visible. One queued by another account waits the same way, for that account.
const clientFor = (metadata: unknown) => {
  const token = getAuthToken();
  if (!token) throw new Error("Not authenticated");
  if (!canSend(metadata)) throw new Error(`Queued by account ${accountOf(metadata)}`);
  // Signed with this token throughout: an edit can take several requests, and someone else may
  // sign in between them
  return clientSignedWith(token);
};

const syncEach =
  (sync: (m: PendingWrite, client: Client) => Promise<void>) =>
  async ({ transaction }: { transaction: { metadata: unknown; mutations: PendingWrite[] } }) => {
    const client = clientFor(transaction.metadata);
    for (const m of transaction.mutations) await sync(m, client);
  };

const syncTask = syncMutation("tasks", ({ api }) => api.tasks, tasksCollection);
const syncCategory = syncMutation("categories", ({ api }) => api.categories, categoriesCollection, [
  "collaborators",
]);
const syncNote = syncMutation("notes", ({ api }) => api.notes, notesCollection);
// The server takes the writer from the session and stamps the rest
const syncMessage = syncMutation("messages", ({ api }) => api.messages, messagesCollection, [
  "userId",
  "user",
  "editedAt",
  "receivedAt",
]);

// One row per task, keyed by it, and the server only ever moves it forward, so every write is
// the same upsert. Refused after losing the task, the row is dropped with the rest of it.
const syncThreadRead = async ({ modified }: PendingWrite, client: Client) => {
  const { id, readAt } = modified as ThreadRead;
  // A message's received_at, which the server wrote
  const json = { taskId: id, readAt: readAt as ISODateString };
  const res = await assertOk(await client.api["thread-reads"].$put({ json }));
  await threadReadsCollection.utils.writeUpsert(await res.json());
};

export type TaskDeleteMetadata = { taskIds: string[] };
// An outbox saved by an older version can hold a single delete
type LegacyTaskDeleteMetadata = { taskId: string };

// One request for the task: the server deletes its subtasks with it, so a DELETE per subtask
// would 404
const deleteTaskWithSubtasks = async ({
  transaction,
}: {
  transaction: { metadata: Record<string, unknown>; mutations: PendingWrite[] };
}) => {
  const client = clientFor(transaction.metadata);
  const metadata = transaction.metadata as TaskDeleteMetadata | LegacyTaskDeleteMetadata;
  const taskIds = "taskIds" in metadata ? metadata.taskIds : [metadata.taskId];
  for (const taskId of taskIds) {
    console.log(`[sync:tasks] DELETE → id=${taskId} with subtasks`);
    await assertDeleted(await client.api.tasks.$delete({ json: { id: taskId } }));
  }
  for (const m of transaction.mutations)
    if (m.collection !== notesCollection) await writeDeleted(tasksCollection, m.key);
  // An outbox saved by an older version can hold note unlinks with the delete; refetch for those
  if (transaction.mutations.some((m) => m.collection === notesCollection))
    refetchLater(notesCollection);
};

// A delete only hid the task on the server, so Undo clears that rather than adding it again
const restoreTask = async (m: PendingWrite, client: Client) => {
  console.log(`[sync:tasks] restore key=${m.key}`);
  const res = await assertOk(
    await client.api.tasks.$put({
      json: { id: m.key, deletedAt: null, updatedAt: m.modified.updatedAt as ISODateString },
    }),
  );
  await tasksCollection.utils.writeUpsert({ ...m.modified, ...(await res.json()) } as never);
};

// Parents before their subtasks, which the server restores one by one. An outbox saved by an
// older version can hold note relinks with the restore.
const restoreTasksAndNotes = async ({
  transaction,
}: {
  transaction: { metadata: unknown; mutations: PendingWrite[] };
}) => {
  const client = clientFor(transaction.metadata);
  for (const m of transaction.mutations)
    await (m.collection === notesCollection ? syncNote(m, client) : restoreTask(m, client));
};

export type ShareFilingMetadata = { taskId: string; categoryId: string | null };

// Filing changes the recipient's share, not the task, so it has an endpoint of its own
const fileShare = async ({
  transaction,
}: {
  transaction: { metadata: Record<string, unknown>; mutations: PendingWrite[] };
}) => {
  const client = clientFor(transaction.metadata);
  const { taskId, categoryId } = transaction.metadata as ShareFilingMetadata;
  console.log(`[sync:tasks] file share → task=${taskId} list=${categoryId}`);
  await assertOk(await client.api.tasks.share.$put({ json: { taskId, categoryId } }));
  const [filed] = transaction.mutations;
  if (filed)
    await writeAccepted({ ...filed, modified: { id: taskId, shares: filed.modified.shares } });
};

export type ShareTaskMetadata = {
  id: string;
  taskId: string;
  username: string;
  permission: "view" | "edit";
};

const shareTask = async ({
  transaction,
}: {
  transaction: { metadata: Record<string, unknown>; mutations: PendingWrite[] };
}) => {
  const client = clientFor(transaction.metadata);
  const json = transaction.metadata as ShareTaskMetadata;
  console.log(`[sync:tasks] share → task=${json.taskId}`);
  const res = await assertOk(await client.api.tasks.share.$post({ json }));
  const stored: { id: string } = await res.json();
  for (const m of transaction.mutations) {
    // The server keeps a share they already had, from another device, under its own id
    const shares = (m.modified.shares as Task["shares"]).map((share) =>
      share.id === json.id ? { ...share, ...stored } : share,
    );
    await writeAccepted({ ...m, modified: { id: m.key, shares } });
  }
};

export type UnshareTaskMetadata = { id: string };

const unshareTask = async ({
  transaction,
}: {
  transaction: { metadata: Record<string, unknown>; mutations: PendingWrite[] };
}) => {
  const client = clientFor(transaction.metadata);
  const { id } = transaction.metadata as UnshareTaskMetadata;
  console.log(`[sync:tasks] unshare → share=${id}`);
  const res = await assertDeleted(await client.api.tasks.share.$delete({ json: { id } }));
  for (const m of transaction.mutations)
    await writeAccepted({ ...m, modified: { id: m.key, shares: m.modified.shares } });
  // They may still have it under another device's share, which the list then shows
  if (res.status === 404) refetchLater(tasksCollection);
};

const syncedRow = <Row extends { id: string }>(list: string, id: string) =>
  queryClient.getQueryData<Row[]>([list])?.find((row) => row.id === id);

// Onto the list as it's synced now: the edit holds everyone in it when it was made, which would
// bring back someone the server refused since, or drop someone added on another device
const writeMembers = async (
  listId: string,
  change: (members: Category["collaborators"]) => ListMember[],
) => {
  const list = syncedRow<Category>("categories", listId);
  if (!list) return;
  await writeAccepted({
    type: "update",
    key: listId,
    modified: { id: listId, collaborators: change(list.collaborators) },
    collection: categoriesCollection,
  });
};

// Only what the edit changed, since the live event can bring a newer row before the answer
const writeChanges = (m: PendingWrite) =>
  writeAccepted(m.type === "update" ? { ...m, modified: { id: m.key, ...m.changes } } : m);

export type ListMemberMetadata = { member: ListMember };

const shareList = async ({
  transaction,
}: {
  transaction: { metadata: Record<string, unknown> };
}) => {
  const client = clientFor(transaction.metadata);
  const { member } = transaction.metadata as ListMemberMetadata;
  const { id, categoryId, userId, user } = member;
  console.log(`[sync:categories] share → list=${categoryId} user=${userId}`);
  await assertOk(
    await client.api.categories[":id"].collaborators.$post({
      param: { id: categoryId },
      json: { id, username: user.username },
    }),
  );
  await writeMembers(categoryId, (members) => withMember(members, member));
};

export type ListLeavingMetadata = { categoryId: string; userId: string };

// Someone the list's owner removes, whose page keeps the list, or you, whose page loses it
const leaveList = async ({
  transaction,
}: {
  transaction: { metadata: Record<string, unknown>; mutations: PendingWrite[] };
}) => {
  const client = clientFor(transaction.metadata);
  const { categoryId, userId } = transaction.metadata as ListLeavingMetadata;
  console.log(`[sync:categories] leave → list=${categoryId} user=${userId}`);
  await assertDeleted(
    await client.api.categories[":id"].collaborators[":userId"].$delete({
      param: { id: categoryId, userId },
    }),
  );
  for (const m of transaction.mutations)
    if (m.collection === categoriesCollection && m.type === "update")
      await writeMembers(categoryId, (members) => withoutMember(members, userId));
    else await writeChanges(m);
  refetchSharedLists();
};

const restoreListMember = async ({
  transaction,
}: {
  transaction: { metadata: Record<string, unknown>; mutations: PendingWrite[] };
}) => {
  const client = clientFor(transaction.metadata);
  const { member } = transaction.metadata as ListMemberMetadata;
  const { categoryId, userId } = member;
  console.log(`[sync:categories] restore → list=${categoryId} user=${userId}`);
  await assertOk(
    await client.api.categories[":id"].collaborators[":userId"].restore.$post({
      param: { id: categoryId, userId },
    }),
  );
  await writeMembers(categoryId, (members) => withMember(members, member));
  for (const m of transaction.mutations) {
    const alreadyBack = m.type === "insert" && syncedRow("tasks", m.key);
    if (m.collection === tasksCollection && !alreadyBack) await writeChanges(m);
  }
  // Not every task comes back: one they've moved since stays where they put it
  refetchSharedLists();
};

export type CategoryDeleteMetadata = {
  categoryId: string;
  tasks: CategoryTaskAction;
  taskIds: string[] | undefined;
};

// One request for the category and its tasks: the server moves or deletes collaborators'
// tasks too, which this user can't change one by one
const deleteCategoryWithTasks = async ({
  transaction,
}: {
  transaction: { metadata: Record<string, unknown>; mutations: PendingWrite[] };
}) => {
  const client = clientFor(transaction.metadata);
  const { categoryId, tasks, taskIds } = transaction.metadata as CategoryDeleteMetadata;
  console.log(`[sync:categories] DELETE → id=${categoryId} tasks=${tasks}`);
  await assertDeleted(
    await client.api.categories.$delete({ json: { id: categoryId, tasks, taskIds } }),
  );
  for (const m of transaction.mutations) await writeAccepted(m);
  refetchLater(categoriesCollection, tasksCollection, notesCollection);
};

export type CategoryRestoreMetadata = { categoryId: string };

// One request: the server kept the list, its sharing and its tasks, collaborators' tasks too
const restoreCategoryWithTasks = async ({
  transaction,
}: {
  transaction: { metadata: Record<string, unknown>; mutations: PendingWrite[] };
}) => {
  const client = clientFor(transaction.metadata);
  const { categoryId } = transaction.metadata as CategoryRestoreMetadata;
  console.log(`[sync:categories] restore → id=${categoryId}`);
  const res = await assertOk(
    await client.api.categories[":id"].restore.$post({ param: { id: categoryId } }),
  );
  for (const m of transaction.mutations) await writeAccepted(m);
  await categoriesCollection.utils.writeUpsert((await res.json()) as never);
  refetchLater(categoriesCollection, tasksCollection, notesCollection);
};

export type ContactRemovalMetadata = { contactId: string };

// Removing a contact takes each out of the lists the other shared
const refetchSharedLists = () => refetchLater(categoriesCollection, tasksCollection);

const removeContact = async ({
  transaction,
}: {
  transaction: { metadata: Record<string, unknown> };
}) => {
  const client = clientFor(transaction.metadata);
  const { contactId } = transaction.metadata as ContactRemovalMetadata;
  console.log(`[sync:contacts] DELETE → id=${contactId}`);
  await assertDeleted(await client.api.contacts[":id"].$delete({ param: { id: contactId } }));
  await writeDeleted(contactsCollection, contactId);
  refetchSharedLists();
};

const restoreContact = async ({
  transaction,
}: {
  transaction: { metadata: Record<string, unknown>; mutations: PendingWrite[] };
}) => {
  const client = clientFor(transaction.metadata);
  const { contactId } = transaction.metadata as ContactRemovalMetadata;
  console.log(`[sync:contacts] restore → id=${contactId}`);
  await assertOk(await client.api.contacts[":id"].restore.$post({ param: { id: contactId } }));
  const [restored] = transaction.mutations;
  if (restored) await contactsCollection.utils.writeUpsert(restored.modified as never);
  // An invite accepted meanwhile made the pair a new row, which the server kept instead
  refetchLater(contactsCollection);
  refetchSharedLists();
};

// Deleted or purged meanwhile, by someone else or a late replay of this one: still gone
const assertAttachmentGone = (res: Response) =>
  res.status === 404 || res.status === 410 ? res : assertOk(res);

const deleteAttachment = async ({
  transaction,
}: {
  transaction: { metadata: unknown; mutations: PendingWrite[] };
}) => {
  const client = clientFor(transaction.metadata);
  for (const m of transaction.mutations) {
    console.log(`[sync:attachments] DELETE → id=${m.key}`);
    await assertAttachmentGone(await client.api.attachments.$delete({ json: { id: m.key } }));
    await writeDeleted(attachmentsCollection, m.key);
  }
};

// A delete only hid it on the server, so Undo clears that rather than adding it again
const restoreAttachment = async ({
  transaction,
}: {
  transaction: { metadata: unknown; mutations: PendingWrite[] };
}) => {
  const client = clientFor(transaction.metadata);
  for (const m of transaction.mutations) {
    console.log(`[sync:attachments] restore → id=${m.key}`);
    const res = await assertOk(await client.api.attachments.$put({ json: { id: m.key } }));
    await attachmentsCollection.utils.writeUpsert(await res.json());
  }
};

/** Whose an edit is once it's sent: one queued signed out goes with whoever is signed in. */
const senderOf = (metadata: unknown) => accountOf(metadata) ?? getSignedInUserId();

const tellingRefusals = (mutationFns: OfflineConfig["mutationFns"]): OfflineConfig["mutationFns"] =>
  Object.fromEntries(
    Object.entries(mutationFns).map(([mutationFnName, send]) => [
      mutationFnName,
      async (params) => {
        const { id, metadata, mutations } = params.transaction;
        const sender = senderOf(metadata);
        try {
          return await send(params);
        } catch (err) {
          if (err instanceof NonRetriableError)
            await tellRefusal({ id, mutationFnName, mutations }, sender, err.message);
          throw err;
        }
      },
    ]),
  );

export const offline = new SharedOutboxExecutor({
  leaderElection: tabLeader(),
  storage: createOutboxStorage((value) => canSend(value.metadata)),
  canSend,
  collections: {
    tasks: tasksCollection,
    categories: categoriesCollection,
    notes: notesCollection,
    contacts: contactsCollection,
    attachments: attachmentsCollection,
    messages: messagesCollection,
    threadReads: threadReadsCollection,
  },
  mutationFns: tellingRefusals({
    syncTasks: syncEach(syncTask),
    syncCategories: syncEach(syncCategory),
    syncNotes: syncEach(syncNote),
    syncMessages: syncEach(syncMessage),
    syncThreadReads: syncEach(syncThreadRead),
    deleteTask: deleteTaskWithSubtasks,
    restoreTasks: restoreTasksAndNotes,
    fileShare,
    shareTask,
    unshareTask,
    shareList,
    leaveList,
    restoreListMember,
    deleteCategory: deleteCategoryWithTasks,
    restoreCategory: restoreCategoryWithTasks,
    removeContact,
    restoreContact,
    deleteAttachment,
    restoreAttachment,
  }),
  // Queued by another tab on a newer build than this one, which drops it
  onUnknownMutationFn: (mutationFnName, { id, metadata, mutations }) =>
    void tellRefusal({ id, mutationFnName, mutations }, senderOf(metadata), ""),
  // Only a refusal, a NonRetriableError, may drop an edit, since only that is told. The default
  // policy also drops one whose error happens to hold a "403", as an id in it can.
  shouldRetry: () => true,
});

offline.waitForInit().catch(console.error);

let account = getSignedInUserId();

// Signed out, the refetches empty the lists, and drop an answer still on its way for the account
subscribeAuthToken(() => {
  if (getSignedInUserId() !== account) {
    account = getSignedInUserId();
    offline.accountChanged();
  }
  // Replays queued edits now instead of after their retry backoff, ahead of the refetches.
  if (getAuthToken()) offline.getOnlineDetector().notifyOnline();
  tasksCollection.utils.refetch().catch(console.error);
  categoriesCollection.utils.refetch().catch(console.error);
  notesCollection.utils.refetch().catch(console.error);
  contactsCollection.utils.refetch().catch(console.error);
  attachmentsCollection.utils.refetch().catch(console.error);
  messagesCollection.utils.refetch().catch(console.error);
  threadReadsCollection.utils.refetch().catch(console.error);
});
