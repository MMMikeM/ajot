---
name: tanstack-db
description: Use when writing or modifying code that touches TanStack DB collections, live queries, mutations, offline transactions, or sync — including adding features, fixing bugs, or refactoring data access patterns. Triggers on imports from @tanstack/db, @tanstack/react-db, @tanstack/offline-transactions, @tanstack/query-db-collection.
---

# TanStack DB

## Overview

TanStack DB provides local-first reactive collections with offline-first sync. This project uses it for all client-side data access with each list's last server response saved to IndexedDB (`lib/db/snapshot.ts`) so a new tab fills before the server answers.

## Project Architecture

### Collections

Seven collections in `packages/client/src/lib/db/collections.ts`, each keyed by its row's `id`, with the row types in `lib/types.ts`:

| Collection              | Row type     | One row is                                              |
| ----------------------- | ------------ | ------------------------------------------------------- |
| `tasksCollection`       | `Task`       | a task or subtask, with its shares                      |
| `categoriesCollection`  | `Category`   | a list, with its collaborators                          |
| `notesCollection`       | `Note`       | a note on a task                                        |
| `contactsCollection`    | `Contact`    | someone you can share with                              |
| `attachmentsCollection` | `Attachment` | a file on a task                                        |
| `messagesCollection`    | `Message`    | a message in a task's conversation                      |
| `threadReadsCollection` | `ThreadRead` | how far you've read a conversation, under its task's id |

Creation pattern:

```ts
createCollection(
  queryCollectionOptions({
    id: "tasks",
    queryKey: ["tasks"] as const,
    queryFn: async () => (await client.api.tasks.$get()).json(),
    queryClient,
    getKey: (item) => item.id,
  }),
);
```

`restoreSnapshot` seeds each `[key]` query from IndexedDB before the collections are created, and saves it again after every successful update. Bump its `SCHEMA_VERSION` when a row's shape changes.

### Reading Data

Wrapper hooks in `lib/db/hooks.ts`:

```ts
export const useTasks = () => useLiveQuery(tasksCollection);
export const useCategories = () => useLiveQuery(categoriesCollection);
// Returns { data: T[] | undefined, isLoading: boolean }
```

Current pattern: fetch full collection, filter in React:

```ts
const { data: allTasks, isLoading } = useTasks();
const active = (allTasks ?? []).filter((t) => t.status !== "done");
```

For non-reactive raw access:

```ts
const all = [...(tasksCollection.state?.values() ?? [])];
```

### Live Query DSL (Preferred for New Code)

Instead of fetching everything and filtering in JS, use the query builder for reactive, optimized queries. See @live-queries.md for the full API reference. For the query collection API (TanStack Query integration, direct writes, persistence handlers), see @query-collection.md.

```ts
import { useLiveQuery } from "@tanstack/react-db";
import { eq, and } from "@tanstack/db";

// Replaces: useTasks() + .filter(t => t.categoryId === id && t.status !== "done")
const { data: tasks } = useLiveQuery(
  (q) =>
    q
      .from({ t: tasksCollection })
      .where(({ t }) => and(eq(t.categoryId, categoryId), not(eq(t.status, "done"))))
      .orderBy(({ t }) => t.sortOrder),
  [categoryId],
);
```

Key patterns for this project:

- `useLiveQuery(collection)` — subscribe to full collection (existing pattern)
- `useLiveQuery((q) => q.from(...).where(...))` — reactive filtered query
- `useLiveQuery((q) => { if (!id) return undefined; return q.from(...) }, [id])` — conditional query
- `useLiveSuspenseQuery` — for Suspense boundaries (data always defined)

### Mutations

For the full TanStack DB mutations API (createOptimisticAction, createPacedMutations, createTransaction, transaction lifecycle, PendingMutation type), see @mutations-optimistic.md.

For the full offline transactions API (OfflineExecutor, outbox, leader election, idempotency keys, NonRetriableError), see @offline-transactions.md.

This project wraps mutations in offline transactions for deferred server sync:

```ts
import { createOfflineTransaction } from "~/lib/db/offline";

// Insert
const tx = createOfflineTransaction({ mutationFnName: "syncTasks" });
tx.mutate(() =>
  tasksCollection.insert({ ...fields, id: nanoid(), createdAt: now(), updatedAt: now() }),
);

// Update (immer-like draft)
const tx = createOfflineTransaction({ mutationFnName: "syncTasks" });
tx.mutate(() =>
  tasksCollection.update(id, (draft) =>
    Object.assign(draft, { ...fields, updatedAt: stampAfter(draft.updatedAt) }),
  ),
);

// Delete
const tx = createOfflineTransaction({ mutationFnName: "syncTasks" });
tx.mutate(() => tasksCollection.delete(id));
```

`offline` is a `SharedOutboxExecutor` (`lib/db/shared-outbox.ts`), not the library's plain executor: every tab, and every edit made before the executor starts, queues in the one outbox, and the leader tab (`lib/db/tab-leader.ts`) sends it. The reference's "non-leader tabs run online-only" doesn't hold here.

**Rules:**

- Always wrap in `createOfflineTransaction()` from `lib/db/offline.ts`, never the executor's own `offline.createOfflineTransaction()`: the wrapper records whose edit it is, and one that doesn't say is sent by whoever signs in next
- Never await a `refetch()` in a mutation function in `offline.ts`: write the rows directly and use `refetchLater` (`lib/db/synced-writes.ts`)
- An edit the server refuses is told by a shared toast (`lib/db/refused-edits.ts`). A caller that tells the person itself passes the transaction to `onRefused` (`lib/db/offline.ts`), never its own `when("settled")` handler, which would tell it twice
- Always set `updatedAt`: `now()` on insert, and on update `stampAfter(draft.updatedAt)` (`change` in `hooks.ts`), which beats the row's last change even when the device's clock is slow
- `mutationFnName` is a key of `mutationFns` in `offline.ts`. `"syncTasks"`, `"syncCategories"`, `"syncNotes"`, `"syncMessages"` and `"syncThreadReads"` send the rows as changed; what the server does in one request of its own (deleting a task with its subtasks, sharing, filing, restoring) has a key of its own
- IDs: `nanoid()` for tasks, `crypto.randomUUID()` for everything else

### SSE Sync Writes

Server pushes mutations via SSE. Applied with collection utilities, which all return promises:

```ts
await collection.utils.writeUpsert(data); // Insert or update from server
await collection.utils.writeUpdate(data); // Update from server (rejects if the key is missing)
await collection.utils.writeDelete(key); // Remove
await collection.utils.refetch(); // Re-fetch from queryFn
```

Always await or `.catch` these. In the offline mutation functions (`lib/db/offline.ts`), await the write before returning, or the row briefly shows its old value.

### Sync State

```ts
import { useSyncState, usePendingMutations } from "~/lib/sync/sse";

const state = useSyncState(); // "disconnected" | "connecting" | "connected"
const pending = usePendingMutations(); // true if unsynced mutations
await offline.waitForInit(); // Wait for storage + outbox replay
```

## Common Mistakes

| Mistake                                                      | Fix                                                                |
| ------------------------------------------------------------ | ------------------------------------------------------------------ |
| Forgetting `updatedAt` on mutations, or `now()` on an update | An older stamp loses to the row's last change, and can cause a 409 |
| Using `tasksCollection.insert()` without offline transaction | Mutation won't sync to server                                      |
| Accessing `data` without checking `isLoading`                | `data` is `undefined` during load                                  |
| Mutating draft object directly without `Object.assign`       | Use `Object.assign(draft, fields)` pattern                         |
| Using wrong `mutationFnName`                                 | Must be a key of `mutationFns` in `offline.ts`                     |
