import {
  IndexedDBAdapter,
  LocalStorageAdapter,
  type StorageAdapter,
} from "@tanstack/offline-transactions";

const JOURNAL_PREFIX = "outbox-journal:";
const SENT_PREFIX = "outbox-sent:";
const LAST_QUEUED = "outbox-last-queued";

const journalKey = (key: string) => `${JOURNAL_PREFIX}${key}`;
const sentKey = (key: string) => `${SENT_PREFIX}${key}`;

const keysUnder = (prefix: string) =>
  Object.keys(localStorage)
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length));

const journalKeys = () => keysUnder(JOURNAL_PREFIX);

const writeLocal = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (err) {
    console.warn(`[outbox] localStorage write of ${key} failed:`, err);
    return false;
  }
};

let lastQueuedAt = 0;

/**
 * When an edit was queued, always later than the one before it. Edits are sent in this order, and
 * two made in one millisecond, or either side of the clock stepping back, would otherwise be sent
 * in the order of their random ids.
 */
export const nextQueueTime = () => {
  const saved = Number(localStorage.getItem(LAST_QUEUED));
  lastQueuedAt = Math.max(Date.now(), lastQueuedAt + 1, saved + 1);
  writeLocal(LAST_QUEUED, String(lastQueuedAt));
  return new Date(lastQueuedAt);
};

// The library's defaults, where outboxes saved before this file opened the store itself are
const OUTBOX_DB = "offline-transactions";
const OUTBOX_STORE = "transactions";

/**
 * The library's adapter holds on to a connection the browser has lost, so every later use of it
 * fails, and answers a failed read as nothing stored. An edit missing from the outbox is one the
 * leader has sent, so every tab would settle its unsent edits. This one tries once more on a new
 * connection, and rejects when that fails too.
 */
const connectOutbox = () => {
  let current: Promise<IDBDatabase> | undefined;
  const connect = () =>
    (current ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(OUTBOX_DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(OUTBOX_STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }));

  const attempt = async <T>(
    mode: IDBTransactionMode,
    query: (store: IDBObjectStore) => IDBRequest<T>,
  ) => {
    const connection = connect();
    try {
      const db = await connection;
      return await new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(OUTBOX_STORE, mode);
        const request = query(transaction.objectStore(OUTBOX_STORE));
        // A request that succeeded can still be rolled back with its transaction
        transaction.oncomplete = () => resolve(request.result);
        transaction.onabort = () => reject(transaction.error ?? request.error);
      });
    } catch (err) {
      if (current === connection) current = undefined;
      void connection.then(
        (db) => db.close(),
        () => {},
      );
      throw err;
    }
  };

  const ask = <T>(mode: IDBTransactionMode, query: (store: IDBObjectStore) => IDBRequest<T>) =>
    attempt(mode, query).catch(() => attempt(mode, query));

  // One at a time: an edit's first save, tried again, mustn't land after the delete that followed it
  let writing: Promise<unknown> = Promise.resolve();
  const write = (query: (store: IDBObjectStore) => IDBRequest) => {
    const written = writing.then(() => ask("readwrite", query));
    writing = written.catch(() => {});
    return written;
  };

  return {
    get: async (key: string) =>
      ((await ask("readonly", (store) => store.get(key))) as string | undefined) ?? null,
    keys: async () => (await ask("readonly", (store) => store.getAllKeys())) as string[],
    put: (key: string, value: string) => write((store) => store.put(value, key)),
    delete: (key: string) => write((store) => store.delete(key)),
    clear: () => write((store) => store.clear()),
  };
};

/** A queued transaction as the library stores it, which keeps these at the top. */
type StoredTransaction = { metadata?: unknown; createdAt?: string };

export type OutboxStorage = StorageAdapter & {
  /**
   * Saves an edit for another tab, the leader, to send: in localStorage alone, as it's called. Its
   * IndexedDB write could commit after the leader had sent the edit and removed it, which would
   * queue it to be sent again. Resolves false if it didn't fit there and had to wait for IndexedDB.
   */
  keep: (key: string, value: string) => Promise<boolean>;
  /**
   * What `keys` lists from localStorage alone, for when IndexedDB can't be read: never an answer
   * to whether an edit was sent, only edits there are to send.
   */
  journaledKeys: () => string[];
  /** The transaction as this tab last saved or listed it, whatever has become of it since. */
  lastSeen: (key: string) => string | null;
  /** Called each time IndexedDB fails, on a new connection too. */
  onFailure: (listener: () => void) => void;
};

/**
 * The outbox in IndexedDB, each write also kept in localStorage until IndexedDB has committed it.
 * A page that unloads aborts its IndexedDB transactions still in flight, so a change made just
 * before a reload or a closed tab would be lost; a localStorage write has landed by the time `set`
 * returns its promise. Without IndexedDB, or once it fails, localStorage holds the outbox on its
 * own: a write of the library's that rejects would drop the edit, and one it makes as an edit
 * settles would stop it sending until the page reloads. A transaction `isVisible` turns down stays
 * stored but isn't listed, so the executor neither shows nor sends it.
 */
const journaledStorage = (isVisible: (stored: StoredTransaction) => boolean): OutboxStorage => {
  const database = IndexedDBAdapter.probe().then(({ available }) =>
    available ? connectOutbox() : null,
  );
  const failureListeners = new Set<() => void>();
  const failed = (err: unknown) => {
    console.warn("[outbox] IndexedDB failed:", err);
    for (const listener of failureListeners) listener();
  };

  const seen = new Map<string, string>();
  // `keys` reads each transaction to see whose it is, and the library then reads each one it
  // listed: that second read takes the first's value instead of going back to IndexedDB
  const listedValues = new Map<string, string>();

  const read = async (key: string) =>
    localStorage.getItem(journalKey(key)) ?? (await (await database)?.get(key)) ?? null;

  const listed = async (key: string) => listedAs(key, await read(key));

  const listedAs = (key: string, value: string | null) => {
    if (value === null) return false;
    try {
      const stored = JSON.parse(value) as StoredTransaction;
      if (!isVisible(stored)) return false;
      lastQueuedAt = Math.max(lastQueuedAt, Date.parse(stored.createdAt ?? "") || 0);
    } catch {
      // Left for the library, which reports what it can't read
    }
    listedValues.set(key, value);
    seen.set(key, value);
    return true;
  };

  const listStored = async () => {
    const db = await database;
    if (!db) return [];
    for (const key of keysUnder(SENT_PREFIX)) {
      await db.delete(key);
      localStorage.removeItem(sentKey(key));
    }
    return db.keys();
  };

  const set = async (key: string, value: string) => {
    listedValues.delete(key);
    const journaled = writeLocal(journalKey(key), value);
    const savedSomewhere = journaled || seen.has(key);
    seen.set(key, value);
    const db = await database;
    try {
      if (!db) {
        if (!journaled) throw new Error("No storage for the outbox");
        return;
      }
      await db.put(key, value);
    } catch (err) {
      failed(err);
      if (savedSomewhere) return;
      seen.delete(key);
      throw err;
    }
    // A later write to the same key has its own journal entry to clear
    if (localStorage.getItem(journalKey(key)) === value) localStorage.removeItem(journalKey(key));
  };

  return {
    // The executor reads a transaction on its own only to rewrite it: it takes a missing one as
    // sent or dropped by someone else, and gives the edit up
    async get(key) {
      const value = listedValues.get(key);
      listedValues.delete(key);
      if (value !== undefined) return value;
      try {
        return await read(key);
      } catch (err) {
        failed(err);
        return seen.get(key) ?? null;
      }
    },
    set,
    async keep(key, value) {
      listedValues.delete(key);
      if (writeLocal(journalKey(key), value)) {
        seen.set(key, value);
        return true;
      }
      await set(key, value);
      return false;
    },
    async delete(key) {
      listedValues.delete(key);
      seen.delete(key);
      localStorage.removeItem(journalKey(key));
      // Until it's gone from IndexedDB, where a page closed now, or a connection that has died,
      // would leave it for the next leader to send again
      writeLocal(sentKey(key), "1");
      try {
        await (await database)?.delete(key);
        localStorage.removeItem(sentKey(key));
      } catch (err) {
        failed(err);
      }
    },
    async keys() {
      const seenBefore = [...seen.keys()];
      // The journal before IndexedDB too: a transaction moving from one to the other, as the
      // leader saves it, is in at least one of them throughout
      const journaledBefore = journalKeys();
      try {
        const stored = await listStored();
        const keys = [...new Set([...journaledBefore, ...stored, ...journalKeys()])];
        const shown = await Promise.all(keys.map(listed));
        for (const key of seenBefore) if (!keys.includes(key)) seen.delete(key);
        return keys.filter((_, i) => shown[i]);
      } catch (err) {
        failed(err);
        throw err;
      }
    },
    journaledKeys: () =>
      journalKeys().filter((key) => listedAs(key, localStorage.getItem(journalKey(key)))),
    lastSeen: (key) => seen.get(key) ?? null,
    onFailure: (listener) => failureListeners.add(listener),
    async clear() {
      listedValues.clear();
      seen.clear();
      for (const key of journalKeys()) localStorage.removeItem(journalKey(key));
      await (await database)?.clear();
    },
  };
};

/** Undefined leaves the choice to the library, which runs online-only with no storage at all. */
export const createOutboxStorage = (isVisible: (stored: StoredTransaction) => boolean) =>
  LocalStorageAdapter.probe().available ? journaledStorage(isVisible) : undefined;
