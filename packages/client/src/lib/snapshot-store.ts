import { inTransaction, openDb, transactionDone } from "~/lib/idb";
// The extension backgrounds write it with no tab open (lib/sync/prewarm.ts), so it lives outside
// lib/db, which they can't import.
const DB_NAME = "newtab-todo-snapshot";
const STORE = "queries";

/**
 * Bump when a saved row's shape changes: the upgrade drops lists saved in the old shape, which
 * would otherwise show until the server answers.
 */
const SCHEMA_VERSION = 1;

export const SNAPSHOT_KEYS = [
  "tasks",
  "categories",
  "notes",
  "contacts",
  "attachments",
  "messages",
  "threadReads",
] as const;

/**
 * The account the lists were saved for, written with them: a page signed into another one, or
 * signed out, doesn't open on them. Lists saved before it existed have none.
 */
export const OWNER_KEY = "owner";

export const openSnapshotDb = () =>
  openDb(DB_NAME, SCHEMA_VERSION, (db) => {
    if (db.objectStoreNames.contains(STORE)) db.deleteObjectStore(STORE);
    db.createObjectStore(STORE);
  });

export const readSnapshot = async (db: IDBDatabase, keys: readonly string[]) => {
  const tx = db.transaction(STORE);
  const store = tx.objectStore(STORE);
  const found = new Map<string, unknown>();
  for (const key of keys) {
    const request = store.get(key);
    request.onsuccess = () => {
      if (request.result !== undefined) found.set(key, request.result);
    };
  }
  await transactionDone(tx);
  return found;
};

const putEntries = (store: IDBObjectStore, entries: Iterable<readonly [string, unknown]>) => {
  for (const [key, data] of entries) {
    if (data === undefined) store.delete(key);
    else store.put(data, key);
  }
};

/**
 * The other lists, if they were saved for another account, go with it: a page opened as this one
 * would otherwise show them as its own. `savedFor` is whose lists the caller knows are there, null
 * for none at all: unless they're another account's, nothing has to be read first.
 */
export const writeListsFor = (
  db: IDBDatabase,
  {
    lists,
    owner,
    savedFor,
  }: {
    lists: readonly (readonly [string, unknown])[];
    owner: string | undefined;
    savedFor: unknown;
  },
) => {
  const tx = db.transaction(STORE, "readwrite");
  const store = tx.objectStore(STORE);
  const write = () => putEntries(store, [...lists, [OWNER_KEY, owner]]);
  if (owner !== undefined && (savedFor === owner || savedFor === null)) {
    write();
    // A page that's closing aborts whatever it hasn't committed: a read's answer, or a second
    // transaction's turn, would come too late
    tx.commit();
    return transactionDone(tx);
  }
  const saved = store.get(OWNER_KEY);
  saved.onsuccess = () => {
    if (saved.result !== owner) for (const key of SNAPSHOT_KEYS) store.delete(key);
    write();
  };
  return transactionDone(tx);
};

/**
 * Writes and closes again: a connection left open would block a newer deploy's upgrade until
 * this one closed it.
 */
export const saveSnapshot = (entries: Iterable<readonly [string, unknown]>) =>
  inTransaction(openSnapshotDb, STORE, "readwrite", (tx) => {
    putEntries(tx.objectStore(STORE), entries);
    return () => {};
  });

/**
 * Saves what `change` makes of the entries saved under `keys`, in one transaction, so nothing
 * another context saves can land in between and be undone.
 */
export const changeSnapshot = (
  keys: readonly string[],
  change: (saved: Map<string, unknown>) => Iterable<readonly [string, unknown]>,
) =>
  inTransaction(openSnapshotDb, STORE, "readwrite", (tx) => {
    const store = tx.objectStore(STORE);
    const reads = keys.map((key) => [key, store.get(key)] as const);
    reads.at(-1)?.[1].addEventListener("success", () => {
      const found = reads.flatMap(([key, { result }]) =>
        result === undefined ? [] : [[key, result as unknown] as const],
      );
      putEntries(store, change(new Map(found)));
    });
    return () => {};
  });

/** Leaves the worker's session, kept in the same store, alone. */
export const clearSavedLists = () =>
  saveSnapshot([...SNAPSHOT_KEYS, OWNER_KEY].map((key) => [key, undefined] as const));

export const loadSnapshotEntry = async (key: string) => {
  const db = await openSnapshotDb();
  try {
    return (await readSnapshot(db, [key])).get(key);
  } finally {
    db.close();
  }
};
