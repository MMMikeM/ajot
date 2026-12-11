import type { SharedText } from "@newtab-todo/shared/share-target";
import { inTransaction, openDb } from "~/lib/idb";

// Apart from the lists' snapshot, whose upgrade drops everything in it: a share is the user's
// only copy until its task and files are added
const DB_NAME = "ajot-shares";
const STORE = "shares";

export type WhereItGoes = { kind: "inbox" } | { kind: "list"; categoryId: string };

/** Someone an add is shared with, under the share's id, so every retry asks for the same share. */
type ShareWith = { id: string; userId: string };

/**
 * Where the extension's menu or popup files a share, and who it's shared with as it's added.
 * Without one, it's an open page's to add and show.
 */
export type ShareDestination = WhereItGoes & { shareWith?: ShareWith[] };

/** Shares picked for these people now, so a retry of the add can't share twice. */
export const shareWithAll = (userIds: readonly string[]): ShareWith[] =>
  userIds.map((userId) => ({ id: crypto.randomUUID(), userId }));

const isShareWith = (share: unknown) =>
  typeof (share as ShareWith | null)?.id === "string" &&
  typeof (share as ShareWith).userId === "string";

/** False for what an older build kept, such as a send, which nothing adds any more. */
export const isDestination = (to: unknown): to is ShareDestination => {
  const { kind, categoryId, shareWith } = (to ?? {}) as Record<string, unknown>;
  const filed = kind === "inbox" || (kind === "list" && typeof categoryId === "string");
  const sharedWith =
    shareWith === undefined || (Array.isArray(shareWith) && shareWith.every(isShareWith));
  return filed && sharedWith;
};

/** A share as kept: its text, and what the menu adds with it, for the account that made it. */
export type KeptShare = SharedText & {
  to?: ShareDestination;
  note?: { id: string; content: string };
  userId?: string;
};

// A share's text under its id, and each of its files under [id, index] beside it, so its task
// and its progress are written without copying a file again
// `added` once its task is in: a retry after that carries on from what follows, so it can't bring
// back a task deleted meanwhile, which adding it again would restore
type KeptText = KeptShare & { taskId?: string; added?: true };
type FileKey = [string, number];

/** Held by whoever adds a share, a page or the extension's background, so it's added once. */
export const shareLockName = (id: string) => `ajot-share-${id}`;

const filesOf = (id: string) => IDBKeyRange.bound([id, 0], [id, Infinity]);

const open = () => openDb(DB_NAME, 1, (db) => db.createObjectStore(STORE));

const inStore = <T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => () => T) =>
  inTransaction(open, STORE, mode, (tx) => run(tx.objectStore(STORE)));

const write = (run: (store: IDBObjectStore) => void) =>
  inStore("readwrite", (store) => {
    run(store);
    return () => undefined;
  });

export const keepShare = (id: string, text: KeptShare, files: File[]) =>
  write((store) => {
    store.put(text, id);
    files.forEach((file, index) => store.put(file, [id, index] satisfies FileKey));
  });

/** The share's text and the files not yet queued from it, oldest first. */
export const readShare = (id: string) =>
  inStore("readonly", (store) => {
    const text = store.get(id);
    const keys = store.getAllKeys(filesOf(id));
    const files = store.getAll(filesOf(id));
    return () => {
      if (!text.result) return undefined;
      const fileKeys = keys.result as FileKey[];
      return {
        text: text.result as KeptText,
        files: (files.result as File[]).map((file, index) => ({ file, key: fileKeys[index]! })),
      };
    };
  });

/** Gives the share the task it goes to, so a page closed partway through finishes on that one. */
export const setShareTask = (id: string, text: KeptShare, taskId: string) =>
  write((store) => store.put({ ...text, taskId } satisfies KeptText, id));

/** Marks the share's task as added, so nothing adds it again. */
export const setShareAdded = (id: string, text: KeptShare, taskId: string) =>
  write((store) => store.put({ ...text, taskId, added: true } satisfies KeptText, id));

export const forgetSharedFile = (key: FileKey) => write((store) => store.delete(key));

export const forgetShare = (id: string) =>
  write((store) => {
    store.delete(id);
    store.delete(filesOf(id));
  });

/** Every share still waiting, by id. */
export const keptShareIds = () =>
  inStore("readonly", (store) => {
    const keys = store.getAllKeys();
    return () => keys.result.filter((key): key is string => typeof key === "string");
  });

const KEPT_CHANNEL = "ajot-shares";

/** Tells open pages a share is waiting for them to add. */
export const announceKeptShare = () => {
  const channel = new BroadcastChannel(KEPT_CHANNEL);
  channel.postMessage("kept");
  channel.close();
};

export const onKeptShare = (listener: () => void) => {
  const channel = new BroadcastChannel(KEPT_CHANNEL);
  channel.onmessage = listener;
  return () => channel.close();
};
