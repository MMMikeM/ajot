import { deepEquals, type Collection } from "@tanstack/db";
import { DeleteOperationItemNotFoundError } from "@tanstack/query-db-collection";

const REFETCH_SOON_MS = 500;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- rows of any collection
type AnyCollection = Collection<any, any, any>;

// This device's own SSE event can remove the row from the synced store before the response lands
export const writeDeleted = async (collection: AnyCollection, key: string | number) => {
  try {
    await collection.utils.writeDelete(key as never);
  } catch (err) {
    if (!(err instanceof DeleteOperationItemNotFoundError)) throw err;
  }
};

type Row = Record<string, unknown>;

const syncedRow = (collection: AnyCollection, key: string | number) =>
  collection._state.getAcceptedSyncedRow(key) as Row | undefined;

/**
 * The row as the server answered an edit to it. A live event newer than the answer can arrive
 * first, and a row gone meanwhile stays gone.
 */
export const writeAnswer = async (
  collection: AnyCollection,
  answer: { id: string; updatedAt?: string },
) => {
  const synced = syncedRow(collection, answer.id);
  if (!synced) return;
  if (answer.updatedAt && (synced.updatedAt as string) > answer.updatedAt) return;
  await collection.utils.writeUpdate(answer);
};

type AcceptedEdit = {
  type: string;
  key: string | number;
  /** The row before the edit and after it; `changes` names the fields it changed. */
  original: object;
  modified: object;
  changes: object;
  collection: unknown;
};

/** Someone a task is shared with, or in a list. */
type Share = { id: string; categoryId: string | null; sharedWithUserId?: string; userId?: string };
// A list made on another device arrives without its people until the next fetch
type Shares = Share[] | null | undefined;

const SHARES = new Set(["shares", "collaborators"]);

const personIn = (share: Share) => share.sharedWithUserId ?? share.userId;
const byPerson = (shares: Shares) =>
  new Map((shares ?? []).map((share) => [personIn(share), share]));

/**
 * Matched by person, not id: a task or list is shared with each only once, and the server keeps the
 * share someone already had, under its own id. One changed since the edit was made is left as it is.
 */
const mergeShares = (synced: Shares, original: Shares, modified: Shares) => {
  const now = byPerson(synced);
  const before = byPerson(original);
  const after = byPerson(modified);
  const kept = (synced ?? []).flatMap((share) => {
    const was = before.get(personIn(share));
    const is = after.get(personIn(share));
    if (!was) return [share];
    if (!is) return share.id === was.id ? [] : [share];
    return [share.categoryId === was.categoryId ? { ...share, categoryId: is.categoryId } : share];
  });
  const added = (modified ?? []).filter(
    (share) => !before.has(personIn(share)) && !now.has(personIn(share)),
  );
  return [...kept, ...added];
};

/**
 * The fields the edit changed that still hold what it replaced. The server may have refused some of
 * them for a later change, or had another edit since, and its live event may already be here:
 * whatever changed since the edit was made is that event's to say.
 */
const notSince = ({ original, modified, changes }: AcceptedEdit, synced: Row) => {
  const [was, is] = [original, modified] as [Row, Row];
  const { updatedAt } = changes as { updatedAt?: string };
  // Stamped at or after the edit, the row is one the server sent with it applied, or someone's
  // later change, even where a field is back to what it was
  if (updatedAt && (synced.updatedAt as string) >= updatedAt) return {};
  const fields: Row = {};
  for (const field of Object.keys(changes))
    if (SHARES.has(field))
      fields[field] = mergeShares(
        synced[field] as Shares,
        was[field] as Shares,
        is[field] as Shares,
      );
    else if (deepEquals(synced[field], was[field])) fields[field] = is[field];
  return fields;
};

/**
 * Writes an edit the server accepted to the synced store, so the row doesn't flick back to its old
 * value once the edit settles, before the server's own copy arrives. Never over that copy: an add
 * already there stays as it is, and a row gone meanwhile stays gone.
 */
export const writeAccepted = async (edit: AcceptedEdit) => {
  const collection = edit.collection as AnyCollection;
  const { type, key, modified } = edit;
  if (type === "delete") return writeDeleted(collection, key);
  const { utils } = collection;
  const synced = syncedRow(collection, key);
  if (type === "insert") {
    if (!synced) await utils.writeUpsert(modified);
    return;
  }
  if (!synced) return;
  const fields = notSince(edit, synced);
  if (Object.keys(fields).length === 0) return;
  await utils.writeUpdate({ ...fields, id: key });
  // A fetch under way loses to this write, and with it whatever else it brings for the row
  if (utils.isFetching) refetchSoon(collection);
};

const refetchDue = new Set<AnyCollection>();

/** One fetch for many edits: on reconnecting, a whole queue of them settles while the lists load. */
const refetchSoon = (collection: AnyCollection) => {
  if (refetchDue.has(collection)) return;
  refetchDue.add(collection);
  setTimeout(() => {
    refetchDue.delete(collection);
    refetchLater(collection);
  }, REFETCH_SOON_MS);
};

/**
 * A mutation function must never await a refetch: once the device reconnects or the page is shown
 * with edits queued, the executor holds every collection's fetched rows until its queue drains
 * (`deferDataRefresh`), and the queue waits on that mutation function, so neither settles.
 */
export const refetchLater = (...collections: AnyCollection[]) => {
  for (const collection of collections) collection.utils.refetch().catch(console.error);
};
