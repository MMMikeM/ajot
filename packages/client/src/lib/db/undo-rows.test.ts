import { createCollection, createTransaction, localOnlyCollectionOptions } from "@tanstack/db";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import {
  attachmentsCollection,
  categoriesCollection,
  contactsCollection,
  tasksCollection,
} from "~/lib/db/collections";
import { deleteAttachment, deleteCategory, deleteTask, removeContact } from "~/lib/db/hooks";

type Row = { id: string };

const updatedAt = vi.hoisted(() => "2026-12-01T09:00:00.000Z");
const queued = vi.hoisted(() => [] as { name: string; rows: object[] }[]);

vi.mock("~/lib/db/collections", () => {
  const holding = (id: string, initialData: object[]) =>
    createCollection(
      localOnlyCollectionOptions({
        id,
        getKey: (row: Row) => row.id,
        initialData: initialData as Row[],
      }),
    );
  return {
    tasksCollection: holding("tasks", [
      { id: "t1", title: "Pack", parentId: null, categoryId: "c1", shares: [], updatedAt },
      { id: "t2", title: "Socks", parentId: "t1", categoryId: null, shares: [], updatedAt },
    ]),
    categoriesCollection: holding("categories", [{ id: "c1", name: "Trip", updatedAt }]),
    contactsCollection: holding("contacts", [{ id: "k1", contactUserId: "u2" }]),
    attachmentsCollection: holding("attachments", [{ id: "a1", name: "ticket.pdf" }]),
  };
});

// What the outbox would save: each queued edit's rows as it has them
vi.mock("~/lib/db/offline", () => ({
  createOfflineTransaction: ({ mutationFnName }: { mutationFnName: string }) => ({
    mutate: (change: () => void) => {
      const transaction = createTransaction({ mutationFn: async () => {} }).mutate(change);
      queued.push({
        name: mutationFnName,
        rows: transaction.mutations.map((mutation) => mutation.modified as object),
      });
      return transaction;
    },
  }),
}));

beforeEach(() => {
  vi.stubGlobal("localStorage", { getItem: () => "u1", setItem: () => {} });
  for (const collection of [
    tasksCollection,
    categoriesCollection,
    contactsCollection,
    attachmentsCollection,
  ])
    void collection.preload();
});

afterEach(() => {
  queued.length = 0;
  vi.unstubAllGlobals();
});

const rowsQueuedAs = (name: string) => queued.find((edit) => edit.name === name)?.rows ?? [];

const libraryFields = (rows: object[]) =>
  rows.flatMap((row) => Object.keys(row).filter((field) => field.startsWith("$")));

// The library reads its own $ fields back off a stored row, so one saved with them keeps saying
// what was true when it was deleted
test("a deleted task comes back with its subtasks and none of the library's fields", () => {
  const undo = deleteTask("t1");
  undo();
  const rows = rowsQueuedAs("restoreTasks");
  expect(rows).toMatchObject([{ id: "t1", title: "Pack" }, { id: "t2" }]);
  expect(libraryFields(rows)).toEqual([]);
});

test("a deleted list and its tasks come back with none of the library's fields", async () => {
  await deleteCategory("c1", "delete").undo();
  const rows = rowsQueuedAs("restoreCategory");
  expect(rows).toMatchObject([{ id: "c1", name: "Trip" }, { id: "t1" }, { id: "t2" }]);
  expect(libraryFields(rows)).toEqual([]);
});

test("a removed contact comes back with none of the library's fields", async () => {
  await removeContact("k1").undo();
  const rows = rowsQueuedAs("restoreContact");
  expect(rows).toEqual([{ id: "k1", contactUserId: "u2" }]);
});

test("a deleted attachment comes back with none of the library's fields", () => {
  const undo = deleteAttachment(attachmentsCollection.get("a1")!);
  undo();
  expect(rowsQueuedAs("restoreAttachment")).toEqual([{ id: "a1", name: "ticket.pdf" }]);
});
