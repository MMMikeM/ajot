import type { Page } from "@playwright/test";

// What a device keeps between pages, read from the stores themselves

type Entry = { key: string; value: unknown };

const entriesOf = (page: Page, database: string, store: string) =>
  page.evaluate(
    ({ database, store }) =>
      new Promise<Entry[]>((done, fail) => {
        const open = indexedDB.open(database);
        // Not created yet: doing it here would leave the app a database with no stores
        open.onupgradeneeded = () => open.transaction?.abort();
        open.onerror = () => done([]);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(store);
          const keys = tx.objectStore(store).getAllKeys();
          const values = tx.objectStore(store).getAll();
          tx.oncomplete = () => {
            db.close();
            // Every store here has string keys
            const names = keys.result as string[];
            done(names.map((key, i) => ({ key, value: values.result[i] })));
          };
          tx.onerror = () => fail(tx.error);
        };
      }),
    { database, store },
  );

/** The lists a page opens on (`lib/snapshot-store.ts`), and whose they are, under `owner`. */
export const savedLists = async (page: Page): Promise<Record<string, unknown>> =>
  Object.fromEntries(
    (await entriesOf(page, "newtab-todo-snapshot", "queries")).map(({ key, value }) => [
      key,
      value,
    ]),
  );

/** The attachments' bytes this device keeps (`lib/files/store.ts`), by `<id>:<file or thumb>`. */
export const savedFiles = async (page: Page) =>
  (await entriesOf(page, "ajot-files", "blobs")).map(({ key }) => key);

type QueuedEdit = { mutationFnName: string; retryCount: number };

/** The outbox's edits, from IndexedDB and its journal in localStorage (`lib/db/outbox-storage.ts`). */
export const queuedEdits = async (page: Page) => {
  const journal = await page.evaluate(() =>
    Object.entries(localStorage).filter(([key]) => key.startsWith("outbox-journal:tx:")),
  );
  const stored = await entriesOf(page, "offline-transactions", "transactions");
  const byKey = new Map<string, string>([
    ...stored.map(({ key, value }) => [key, value as string] as const),
    ...journal.map(([key, value]) => [key.replace("outbox-journal:", ""), value] as const),
  ]);
  return [...byKey.values()].map((edit) => JSON.parse(edit) as QueuedEdit);
};
