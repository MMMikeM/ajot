import "fake-indexeddb/auto";
import { createCollection } from "@tanstack/db";
import { queryCollectionOptions } from "@tanstack/query-db-collection";
import { QueryClient } from "@tanstack/react-query";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { setSignedIn } from "~/lib/auth/signed-in";
import { restoreSnapshot } from "~/lib/db/snapshot";
import { clearSavedLists, loadSnapshotEntry, saveSnapshot } from "~/lib/snapshot-store";

type Row = { id: string; title: string };

const MIKE = { id: "u-mike", name: "Mike", username: "mike" };
const ALEX = { id: "u-alex", name: "Alex", username: "alex" };
const PASSPORT = { id: "t1", title: "Renew passport" };
const MILK = { id: "t2", title: "Buy milk" };

const signIn = (user: typeof MIKE) => setSignedIn({ token: `token-${user.id}`, user });
const signOut = () => setSignedIn({ token: null, user: null });

beforeEach(() => {
  const items = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
    removeItem: (key: string) => items.delete(key),
  });
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("addEventListener", () => {});
  vi.stubGlobal("document", { addEventListener: () => {} });
  signIn(MIKE);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The tasks as a page holds them, loaded with what `server.rows` had. */
const openPage = async (server: { rows: Row[] }) => {
  const queryClient = new QueryClient();
  await restoreSnapshot(queryClient, ["tasks", "notes"]);
  const tasks = createCollection(
    queryCollectionOptions<Row>({
      id: "tasks",
      queryKey: ["tasks"] as const,
      queryFn: async () => server.rows,
      queryClient,
      getKey: (row) => row.id,
    }),
  );
  tasks.subscribeChanges(() => {});
  await tasks.stateWhenReady();
  return { queryClient, tasks };
};

const savedTasks = () => loadSnapshotEntry("tasks");
const savedOwner = () => loadSnapshotEntry("owner");
const pastTheSaveDelay = () => new Promise((resolve) => setTimeout(resolve, 300));

test("a change written into the list, not fetched, is saved", async () => {
  const { tasks } = await openPage({ rows: [PASSPORT] });
  await pastTheSaveDelay();
  await tasks.utils.writeUpsert(MILK);
  await vi.waitFor(async () => expect(await savedTasks()).toEqual([PASSPORT, MILK]));
  await tasks.utils.writeDelete(PASSPORT.id);
  await vi.waitFor(async () => expect(await savedTasks()).toEqual([MILK]));
  expect(await savedOwner()).toBe(MIKE.id);
});

test("a query reset leaves the saved list alone", async () => {
  const { queryClient } = await openPage({ rows: [PASSPORT] });
  await pastTheSaveDelay();
  const query = queryClient.getQueryCache().find({ queryKey: ["tasks"], exact: true });
  query!.reset();
  expect(queryClient.getQueryData(["tasks"])).toBeUndefined();
  await pastTheSaveDelay();
  expect(await savedTasks()).toEqual([PASSPORT]);
});

test("a change still waiting as someone else signs in isn't saved as theirs", async () => {
  const { tasks } = await openPage({ rows: [PASSPORT] });
  await pastTheSaveDelay();
  await clearSavedLists();
  await tasks.utils.writeUpsert(MILK);
  signIn(ALEX);
  await pastTheSaveDelay();
  expect(await savedTasks()).toBeUndefined();
  expect(await savedOwner()).toBeUndefined();
});

test("a change to the last account's list isn't saved before it's fetched again", async () => {
  const server = { rows: [PASSPORT] };
  const { tasks } = await openPage(server);
  await pastTheSaveDelay();
  await clearSavedLists();
  signIn(ALEX);
  await tasks.utils.writeUpsert(MILK);
  await pastTheSaveDelay();
  expect(await savedTasks()).toBeUndefined();

  server.rows = [MILK];
  await tasks.utils.refetch();
  await vi.waitFor(async () => expect(await savedTasks()).toEqual([MILK]));
  expect(await savedOwner()).toBe(ALEX.id);
});

test("signing out clears every saved list, whatever was waiting", async () => {
  const server = { rows: [PASSPORT] };
  const { tasks } = await openPage(server);
  await pastTheSaveDelay();
  await saveSnapshot([["notes", [{ id: "n1" }]]]);
  await tasks.utils.writeUpsert(MILK);

  signOut();
  // As the page's own refetch answers with no token
  server.rows = [];
  await tasks.utils.refetch();
  await pastTheSaveDelay();
  expect(await savedTasks()).toBeUndefined();
  expect(await loadSnapshotEntry("notes")).toBeUndefined();
  expect(await savedOwner()).toBeUndefined();
});

test("the first list saved for an account takes the last one's with it", async () => {
  await saveSnapshot([
    ["tasks", [PASSPORT]],
    ["notes", [{ id: "n1" }]],
    ["owner", MIKE.id],
  ]);
  signIn(ALEX);
  const { queryClient } = await openPage({ rows: [MILK] });
  expect(queryClient.getQueryData(["notes"])).toBeUndefined();
  await vi.waitFor(async () => expect(await savedTasks()).toEqual([MILK]));
  expect(await loadSnapshotEntry("notes")).toBeUndefined();
  expect(await savedOwner()).toBe(ALEX.id);
});
