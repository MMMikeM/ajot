import { expect, test, vi } from "vite-plus/test";
import { taskRoutes } from "./tasks";

// Against the real migrations: which changes count is decided by what each write did to its rows
const { sqlite, me } = await vi.hoisted(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { fileURLToPath } = await import("node:url");
  const { drizzle } = await import("drizzle-orm/node-sqlite");
  const { relations } = await import("../db/schema");
  const { migrate } = await import("../db/migrator");
  const sqlite = new DatabaseSync(":memory:");
  await migrate(
    drizzle({ client: sqlite, relations }),
    fileURLToPath(new URL("../../drizzle", import.meta.url)),
  );
  return { sqlite, me: { id: "alice" } };
});

vi.mock("../db/client", async () => {
  const { drizzle } = await import("drizzle-orm/node-sqlite");
  const { relations } = await import("../db/schema");
  const db = drizzle({ client: sqlite, relations });
  return { db, inTransaction: (run: (tx: typeof db) => unknown) => run(db) };
});
vi.mock("../auth", () => ({ extractToken: () => "token", validateSession: async () => me.id }));
vi.mock("../broadcast", () => ({ broadcast: vi.fn(), broadcastAll: vi.fn() }));
vi.mock("../notify", () => ({ sendNotification: vi.fn(), getUserName: async () => "Someone" }));
vi.mock("./reach", () => ({ sendReachChanges: vi.fn() }));

sqlite.exec(`
  INSERT INTO users (id, name, username, password_hash) VALUES
    ('alice', 'Alice', 'alice', 'x'), ('bob', 'Bob', 'bob', 'x'), ('dave', 'Dave', 'dave', 'x');
  INSERT INTO contacts (id, user_id, contact_user_id) VALUES
    ('ab', 'alice', 'bob'), ('ba', 'bob', 'alice')`);

const day = (n: number) => `2026-01-0${n}T09:00:00.000Z`;

const as = (userId: string) => {
  me.id = userId;
  const send = (method: string, path: string, body?: object) =>
    taskRoutes.request(path, {
      method,
      headers: { authorization: "Bearer token", "content-type": "application/json" },
      body: body && JSON.stringify(body),
    });
  return {
    add: (id: string, at: string, fields: object = {}) =>
      send("POST", "/", { id, userId: "", title: id, createdAt: at, updatedAt: at, ...fields }),
    edit: (id: string, at: string, fields: object) =>
      send("PUT", "/", { id, updatedAt: at, ...fields }),
    remove: (id: string) => send("DELETE", "/", { id }),
    historyStatus: async (id: string, before?: string) =>
      (await send("GET", `/${id}/history${before ? `?before=${before}` : ""}`)).status,
    history: async (id: string) => {
      const response = await send("GET", `/${id}/history`);
      expect(response.status).toBe(200);
      const { events } = (await response.json()) as {
        events: {
          kind: string;
          field: string | null;
          before: string | null;
          after: string | null;
          subtaskId: string | null;
          user: { id: string } | null;
          aboutUser: { id: string } | null;
        }[];
      };
      return events.map((e) =>
        [e.kind, e.field, e.before, e.after, e.subtaskId, e.user?.id, e.aboutUser?.id]
          .filter((part) => part !== null && part !== undefined)
          .join(" "),
      );
    },
  };
};

test("says who did what to a task and its subtasks, newest first, to whoever sees it", async () => {
  const withBob = { shares: [{ id: "to-bob", sharedWithUserId: "bob", permission: "edit" }] };
  expect((await as("alice").add("trip", day(1), withBob)).status).toBe(200);
  expect((await as("bob").edit("trip", day(2), { status: "done" })).status).toBe(200);
  expect((await as("alice").add("visa", day(3), { parentId: "trip" })).status).toBe(200);
  expect((await as("alice").edit("visa", day(4), { title: "Visa forms" })).status).toBe(200);

  const history = await as("bob").history("trip");
  expect(history.slice(0, 3)).toEqual([
    "changed title visa Visa forms visa alice",
    "created visa alice",
    "changed status todo done bob",
  ]);
  expect(new Set(history.slice(3))).toEqual(new Set(["created alice", "shared alice bob"]));
  expect(await as("bob").history("visa")).toEqual(history.slice(0, 2));
  expect(await as("dave").historyStatus("trip")).toBe(404);
});

test("records only what a write changed", async () => {
  await as("alice").add("rent", day(1));
  expect((await as("alice").add("rent", day(1))).status).toBe(200);
  await as("alice").edit("rent", day(2), { title: "rent" });
  expect(await as("alice").history("rent")).toEqual(["created alice"]);
  await as("alice").edit("rent", day(5), { title: "Rent" });
  expect((await as("alice").edit("rent", day(4), { title: "Late" })).status).toBe(409);
  expect((await as("alice").edit("rent", day(5), { title: "Rent" })).status).toBe(200);
  expect(await as("alice").history("rent")).toEqual([
    "changed title rent Rent alice",
    "created alice",
  ]);

  await as("alice").remove("rent");
  await as("alice").edit("rent", day(3), { deletedAt: null });
  await as("alice").edit("rent", day(4), { deletedAt: null });
  expect(await as("alice").history("rent")).toEqual([
    "restored alice",
    "deleted alice",
    "changed title rent Rent alice",
    "created alice",
  ]);
});

test("refuses a page that isn't one it gave out", async () => {
  await as("alice").add("page", day(1));
  for (const before of ["x~foo", "x~1", `${day(1)}~foo`, `${day(1)}~`, day(1)])
    expect(await as("alice").historyStatus("page", before)).toBe(400);
  expect(await as("alice").historyStatus("page", `${day(1)}~1`)).toBe(200);
});
