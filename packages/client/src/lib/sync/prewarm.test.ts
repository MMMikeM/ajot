import "fake-indexeddb/auto";
import type { PushRows } from "@newtab-todo/shared/push-payload";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { loadSnapshotEntry, saveSnapshot } from "~/lib/snapshot-store";
import { createPrewarm } from "~/lib/sync/prewarm";

const SESSION = { serverUrl: "http://server.test", token: "token", userId: "u1" };
const PASSPORT = { id: "t1", title: "Renew passport", updatedAt: "2026-12-01T10:00:00.000Z" };
const MILK = { id: "t2", title: "Buy milk", updatedAt: "2026-12-01T10:01:00.000Z" };

const pushOf = (row: object) =>
  ({
    userId: SESSION.userId,
    events: [{ model: "tasks", action: "insert", data: row }],
  }) as unknown as PushRows;

/** Every request waits until the test answers or fails it. */
const slowServer = () => {
  type Waiting = { path: string; answer: (json: unknown) => void; fail: () => void };
  const waiting: Waiting[] = [];
  vi.stubGlobal(
    "fetch",
    (input: RequestInfo | URL) =>
      new Promise<Response>((resolve, reject) => {
        const { pathname } = new URL(input instanceof Request ? input.url : input);
        waiting.push({
          path: pathname,
          answer: (json) => resolve(Response.json(json)),
          fail: () => reject(new TypeError("Failed to fetch")),
        });
      }),
  );
  return {
    /** The next run's requests, one for each of the seven lists. */
    nextRun: async () => {
      await vi.waitFor(() => expect(waiting).toHaveLength(7));
      return waiting.splice(0);
    },
  };
};

const savedTasks = () => loadSnapshotEntry("tasks");

beforeEach(async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.spyOn(console, "error").mockImplementation(() => {});
  await saveSnapshot([
    ["tasks", [PASSPORT]],
    ["owner", SESSION.userId],
  ]);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("a push's rows are saved while an earlier fetch hangs", async () => {
  const server = slowServer();
  const prewarm = createPrewarm(async () => SESSION);
  void prewarm();
  await server.nextRun();

  void prewarm(pushOf(MILK));
  await vi.waitFor(async () => expect(await savedTasks()).toEqual([PASSPORT, MILK]));
});

test("a fetch from before a push doesn't save its older lists over the push's rows", async () => {
  const server = slowServer();
  const prewarm = createPrewarm(async () => SESSION);
  const before = prewarm();
  const olderRun = await server.nextRun();
  const after = prewarm(pushOf(MILK));
  await vi.waitFor(async () => expect(await savedTasks()).toEqual([PASSPORT, MILK]));

  const renamed = { ...PASSPORT, title: "Renew passports", updatedAt: "2026-12-01T10:00:30.000Z" };
  for (const { path, answer } of olderRun) answer(path === "/api/tasks" ? [renamed] : []);
  await before;
  // The push's own fetch then fails, so its rows are all there is
  for (const { fail } of await server.nextRun()) fail();
  await after;
  expect(await savedTasks()).toEqual([renamed, MILK]);
});
