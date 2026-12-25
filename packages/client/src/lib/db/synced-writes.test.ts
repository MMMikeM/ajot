import { createCollection } from "@tanstack/db";
import { queryCollectionOptions } from "@tanstack/query-db-collection";
import { QueryClient } from "@tanstack/react-query";
import { expect, test, vi } from "vite-plus/test";
import { writeAccepted, writeAnswer } from "~/lib/db/synced-writes";

const BEFORE = "2026-11-09T10:00:00.000Z";
const EDITED = "2026-11-09T10:01:00.000Z";
const LATER = "2026-11-09T10:02:00.000Z";

const share = (sharedWithUserId: string, fields: { id?: string; categoryId?: string } = {}) => ({
  id: `share-${sharedWithUserId}`,
  sharedWithUserId,
  categoryId: null as string | null,
  ...fields,
});

type Row = {
  id: string;
  title: string;
  description: string;
  updatedAt: string;
  shares: ReturnType<typeof share>[];
};

const ORIGINAL: Row = {
  id: "t1",
  title: "Old",
  description: "old",
  updatedAt: BEFORE,
  shares: [share("ann")],
};

/** A collection whose server copy of the row is this, or which has none. */
const syncedAs = async (row: Row | null) => {
  const queryFn = vi.fn(async () => (row ? [row] : []));
  const collection = createCollection(
    queryCollectionOptions({
      queryKey: ["rows"],
      queryFn,
      queryClient: new QueryClient(),
      getKey: (item: Row) => item.id,
    }),
  );
  await collection.preload();
  return { collection, queryFn, synced: () => collection.get("t1") };
};

const accept = async (row: Row | null, changes: Partial<Row>, type = "update") => {
  const { collection, synced } = await syncedAs(row);
  await writeAccepted({
    type,
    key: "t1",
    original: ORIGINAL,
    modified: { ...ORIGINAL, ...changes },
    changes,
    collection,
  });
  return synced();
};

const RENAME = { title: "New", updatedAt: EDITED };

test("an accepted edit is kept until its live event", async () => {
  expect(await accept(ORIGINAL, RENAME)).toMatchObject({ ...ORIGINAL, ...RENAME });
});

test("fields the edit didn't touch keep what changed since", async () => {
  const synced = { ...ORIGINAL, description: "newer" };
  expect(await accept(synced, RENAME)).toMatchObject({ title: "New", description: "newer" });
});

test("a field changed since the edit was made keeps the later value", async () => {
  const synced = { ...ORIGINAL, title: "Theirs" };
  const both = { ...RENAME, description: "mine" };
  expect(await accept(synced, both)).toMatchObject({ title: "Theirs", description: "mine" });
});

test("a field changed back after the edit stays changed back", async () => {
  const synced = { ...ORIGINAL, updatedAt: LATER };
  expect(await accept(synced, RENAME)).toMatchObject({ title: "Old", updatedAt: LATER });
});

test("a task deleted meanwhile stays gone", async () => {
  expect(await accept(null, RENAME)).toBeUndefined();
});

test("an add already here from the server keeps the server's copy", async () => {
  const synced = { ...ORIGINAL, title: "As the server has it" };
  expect(await accept(synced, {}, "insert")).toMatchObject({ title: "As the server has it" });
  expect(await accept(null, {}, "insert")).toMatchObject(ORIGINAL);
});

const sharedWith = (row: Row | undefined) => row?.shares.map((s) => s.sharedWithUserId);

test("sharing with someone keeps a share made elsewhere meanwhile", async () => {
  const synced = { ...ORIGINAL, shares: [share("ann"), share("bea")] };
  const row = await accept(synced, { shares: [share("ann"), share("cam")] });
  expect(sharedWith(row)).toEqual(["ann", "bea", "cam"]);
});

test("sharing with someone who has it by now shows them once, under the server's share", async () => {
  const theirs = share("cam", { id: "from another device" });
  const synced = { ...ORIGINAL, shares: [share("ann"), theirs] };
  const row = await accept(synced, { shares: [share("ann"), share("cam")] });
  expect(row?.shares).toMatchObject([share("ann"), theirs]);
});

test("taking someone off doesn't bring back or take off anyone else", async () => {
  const synced = { ...ORIGINAL, shares: [share("ann"), share("bea")] };
  expect(sharedWith(await accept(synced, { shares: [] }))).toEqual(["bea"]);

  const sharedAgain = share("ann", { id: "shared again since" });
  const row = await accept({ ...ORIGINAL, shares: [sharedAgain] }, { shares: [] });
  expect(row?.shares).toMatchObject([sharedAgain]);
});

test("filing a shared task changes that share alone", async () => {
  const synced = { ...ORIGINAL, shares: [share("ann"), share("bea")] };
  const filed = share("ann", { categoryId: "home" });
  const row = await accept(synced, { shares: [filed] });
  expect(row?.shares).toMatchObject([filed, share("bea")]);
});

const member = (userId: string) => ({ id: `member-${userId}`, userId, categoryId: "home" });
type List = { id: string; collaborators: ReturnType<typeof member>[] };

test.each([
  { edit: "adding someone keeps one added elsewhere", was: "a", now: "ab", is: "ac", left: "abc" },
  { edit: "adding someone brings back no one refused", was: "ab", now: "a", is: "abc", left: "ac" },
  { edit: "removing someone removes no one else", was: "ab", now: "abc", is: "a", left: "ac" },
])("in a list, $edit", async ({ was, now, is, left }) => {
  const people = (ids: string) => ids.split("").map(member);
  const collection = createCollection(
    queryCollectionOptions({
      queryKey: ["lists"],
      queryFn: async (): Promise<List[]> => [{ id: "l1", collaborators: people(now) }],
      queryClient: new QueryClient(),
      getKey: (item: List) => item.id,
    }),
  );
  await collection.preload();
  const changes = { collaborators: people(is) };
  await writeAccepted({
    type: "update",
    key: "l1",
    original: { id: "l1", collaborators: people(was) },
    modified: { id: "l1", ...changes },
    changes,
    collection,
  });
  const members = collection.get("l1")?.collaborators.map((m) => m.userId);
  expect(members?.join("")).toBe(left);
});

const answered = async (row: Row | null, answer: Partial<Row>) => {
  const { collection, synced } = await syncedAs(row);
  await writeAnswer(collection, { id: "t1", ...answer });
  return synced();
};

test("the server's answer is written over the row, keeping what it leaves out", async () => {
  const answer = { title: "As saved", updatedAt: EDITED };
  expect(await answered(ORIGINAL, answer)).toMatchObject({ ...ORIGINAL, ...answer });
});

test("an answer older than the live event that beat it changes nothing", async () => {
  const synced = { ...ORIGINAL, title: "Newer", updatedAt: LATER };
  const answer = { title: "Mine", updatedAt: EDITED };
  expect(await answered(synced, answer)).toMatchObject({ title: "Newer", updatedAt: LATER });
  expect(await answered(null, answer)).toBeUndefined();
});

// The write wins over the whole row a fetch already under way brings, so what else changed in it
// would be lost
test("an edit accepted while the list is being fetched has it fetched again", async () => {
  const { collection, queryFn, synced } = await syncedAs(ORIGINAL);
  let answer = (_rows: Row[]) => {};
  queryFn.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
  const server = { ...ORIGINAL, ...RENAME, description: "newer" };
  queryFn.mockResolvedValue([server]);
  const fetching = collection.utils.refetch();
  await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(2));

  await writeAccepted({
    type: "update",
    key: "t1",
    original: ORIGINAL,
    modified: { ...ORIGINAL, ...RENAME },
    changes: RENAME,
    collection,
  });
  answer([server]);
  await fetching;
  await vi.waitFor(() => expect(synced()).toMatchObject(server));
});
