import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import * as categoryRepo from "../db/category.repo";
import * as taskRepo from "../db/task.repo";
import * as taskShareRepo from "../db/task-share.repo";
import * as userRepo from "../db/user.repo";
import { sendNotification } from "../notify";
import { taskRoutes } from "./tasks";

// vi.mock runs before this file's imports, so the database it builds can only be imported there
const { sqlite, me } = await vi.hoisted(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  return { sqlite: new DatabaseSync(":memory:"), me: { id: "alice" } };
});
vi.mock("../db/client", async () => {
  const { fileURLToPath } = await import("node:url");
  const { drizzle } = await import("drizzle-orm/node-sqlite");
  const { migrate } = await import("../db/migrator");
  const { relations } = await import("../db/schema");
  const db = drizzle({ client: sqlite, relations });
  await migrate(db, fileURLToPath(new URL("../../drizzle", import.meta.url)));
  return { db, inTransaction: (run: (tx: typeof db) => unknown) => run(db) };
});
vi.mock("../auth", () => ({ extractToken: () => "token", validateSession: async () => me.id }));
vi.mock("../broadcast", () => ({
  broadcast: vi.fn(),
  broadcastAll: vi.fn(),
  broadcastPerUser: vi.fn(),
}));
vi.mock("../notify", () => ({ sendNotification: vi.fn(), getUserName: async () => "Someone" }));

const at = (hour: number) => `2026-01-01T${String(hour).padStart(2, "0")}:00:00.000Z`;

type Row = { updatedAt: string; editedAt: string | null; [field: string]: unknown };

const put = async (userId: string, path: string, json: object) => {
  me.id = userId;
  const res = await taskRoutes.request(path, {
    method: "PUT",
    headers: { authorization: "Bearer token", "content-type": "application/json" },
    body: JSON.stringify(json),
  });
  const text = await res.text();
  // The app's own onError, which this router runs without, is what makes a refusal JSON
  const body = (res.ok ? JSON.parse(text) : { error: text }) as Row & { error?: string };
  return { status: res.status, body };
};

const edit = (userId: string, hour: number, fields: object, id = "trip") =>
  put(userId, "/", { id, updatedAt: at(hour), ...fields });

const stored = async (id = "trip") => (await taskRepo.findWithAccess(id, { deleted: true })).task;

const history = async (id = "trip") => {
  me.id = "alice";
  const res = await taskRoutes.request(`/${id}/history`, {
    headers: { authorization: "Bearer token" },
  });
  const { events } = (await res.json()) as {
    events: { at: string; field: string | null; before: string | null; after: string | null }[];
  };
  return events.flatMap(({ at, field, before, after }) =>
    field ? [`${at.slice(11, 13)} ${field} ${before} ${after}`] : [],
  );
};

const addTask = (id: string, fields: Partial<taskRepo.Insert> = {}) =>
  taskRepo.insert(
    { id, userId: "alice", title: "Trip", createdAt: at(1), updatedAt: at(1), ...fields },
    "alice",
  );

beforeEach(async () => {
  vi.mocked(sendNotification).mockClear();
  sqlite.exec("DELETE FROM users");
  for (const id of ["alice", "bob", "carol"])
    await userRepo.insert({ id, name: id, username: id, passwordHash: "x" });
  await addTask("trip");
  await taskShareRepo.insert({ id: "to-bob", taskId: "trip", sharedWithUserId: "bob" }, "alice");
});

describe("an edit older than the task's last change", () => {
  test("is saved when the later change was to another field", async () => {
    await edit("bob", 3, { dueDate: "2027-01-01" });

    const late = await edit("alice", 2, { title: "Trip to Rome" });

    expect(late.status).toBe(200);
    expect(late.body).toMatchObject({ title: "Trip to Rome", dueDate: "2027-01-01" });
    expect(late.body.updatedAt > at(3)).toBe(true);
    expect(await stored()).toMatchObject({ title: "Trip to Rome", updatedAt: late.body.updatedAt });
  });

  test("is refused, in words, when the later change was to the same field", async () => {
    await edit("bob", 3, { title: "Holiday" });
    const before = await stored();

    const late = await edit("alice", 2, { title: "Trip to Rome" });

    expect(late.status).toBe(409);
    expect(late.body.error).toBe("That task was changed or deleted after your change.");
    expect(await stored()).toEqual(before);
  });

  test("keeps its other fields when one of them was changed later", async () => {
    await edit("bob", 3, { title: "Holiday" });

    const late = await edit("alice", 2, { title: "Trip to Rome", description: "Book flights" });

    expect(late.status).toBe(200);
    expect(late.body).toMatchObject({ title: "Holiday", description: "Book flights" });
  });

  test("lands with those of two other devices, whichever order they arrive in", async () => {
    await edit("alice", 4, { status: "done", title: "Third" });
    await edit("alice", 2, { title: "First", dueDate: "2027-01-01" });
    await edit("bob", 3, { title: "Second", dueDate: "2027-02-02", description: "Pack" });

    expect(await stored()).toMatchObject({
      title: "Third",
      status: "done",
      dueDate: "2027-02-02",
      description: "Pack",
    });
  });

  test("loses to a change made at the same moment that got there first", async () => {
    await edit("bob", 2, { title: "Holiday" });

    expect((await edit("alice", 2, { title: "Trip to Rome" })).status).toBe(409);
    expect(await stored()).toMatchObject({ title: "Holiday" });
  });

  test("is still saved when it's sent again after its answer was lost", async () => {
    await edit("alice", 2, { status: "done" });
    const saved = await stored();

    const again = await edit("alice", 2, { status: "done" });

    expect(again.status).toBe(200);
    expect(await stored()).toEqual(saved);
  });

  test("goes in the history at the time it was made", async () => {
    await edit("bob", 3, { dueDate: "2027-01-01" });
    await edit("alice", 2, { title: "Trip to Rome" });

    expect(await history()).toEqual(["03 dueDate null 2027-01-01", "02 title Trip Trip to Rome"]);
  });
});

test("a subtask's changes and its task's are kept apart, though they share a history", async () => {
  await addTask("visa", { parentId: "trip", title: "Visa" });
  await edit("bob", 3, { title: "Visa forms" }, "visa");
  await edit("bob", 3, { description: "Two weeks" });

  expect((await edit("alice", 2, { title: "Trip to Rome" })).status).toBe(200);
  expect((await edit("alice", 2, { description: "By post" }, "visa")).status).toBe(200);
  expect((await edit("alice", 2, { title: "Visas" }, "visa")).status).toBe(409);

  expect(await stored()).toMatchObject({ title: "Trip to Rome", description: "Two weeks" });
  expect(await stored("visa")).toMatchObject({ title: "Visa forms", description: "By post" });
});

describe("a tick made before the task's last change", () => {
  test("is saved with the time it was done", async () => {
    await edit("bob", 3, { title: "Holiday" });

    await edit("alice", 2, { status: "done", completedAt: at(2) });

    expect(await stored()).toMatchObject({ status: "done", completedAt: at(2), title: "Holiday" });
  });

  test("leaves a later status with its own time", async () => {
    await edit("bob", 2, { status: "done", completedAt: at(2) });
    await edit("bob", 4, { status: "todo", completedAt: null });

    const late = await edit("alice", 3, {
      status: "done",
      completedAt: at(3),
      description: "All booked",
    });

    expect(late.status).toBe(200);
    expect(late.body).toMatchObject({
      status: "todo",
      completedAt: null,
      description: "All booked",
    });
  });

  test("doesn't move the time the task was last edited back", async () => {
    await edit("bob", 3, { title: "Holiday" });
    await edit("alice", 2, { description: "Book flights" });

    expect(await stored()).toMatchObject({ editedAt: at(3) });
  });
});

describe("a drag made before the task's last change", () => {
  test("is saved when only something else changed later", async () => {
    await edit("bob", 3, { title: "Holiday" });

    expect((await edit("alice", 2, { sortOrder: "a5" })).status).toBe(200);
    expect(await stored()).toMatchObject({ sortOrder: "a5", title: "Holiday" });
  });

  test("doesn't undo a later one", async () => {
    await edit("bob", 3, { sortOrder: "a7" });
    await edit("bob", 4, { title: "Holiday" });

    expect((await edit("alice", 2, { sortOrder: "a5" })).status).toBe(409);
    expect(await stored()).toMatchObject({ sortOrder: "a7" });
  });

  test("isn't listed in the history, which is what people did to the task", async () => {
    await edit("bob", 2, { sortOrder: "a7" });
    await edit("bob", 3, { title: "Holiday" });

    expect(await history()).toEqual(["03 title Trip Holiday"]);
  });
});

describe("a move made before the task's last change", () => {
  beforeEach(async () => {
    for (const id of ["home", "work"])
      await categoryRepo.insert({ id, userId: "alice", name: id, updatedAt: at(1) });
  });

  test("is saved when only something else changed later", async () => {
    await edit("bob", 3, { title: "Holiday" });

    expect((await edit("alice", 2, { categoryId: "home" })).status).toBe(200);
    expect(await stored()).toMatchObject({ categoryId: "home", title: "Holiday" });
  });

  test("doesn't take it out of the list it was moved to later", async () => {
    await edit("alice", 3, { categoryId: "work" });

    const late = await edit("alice", 2, { categoryId: "home", title: "Trip to Rome" });

    expect(late.status).toBe(200);
    expect(late.body).toMatchObject({ categoryId: "work", title: "Trip to Rome" });
  });

  test("doesn't undo the task going to the Inbox when its list was deleted", async () => {
    await edit("alice", 2, { categoryId: "work" });
    await categoryRepo.removeWithTasks("work", "uncategorise", undefined, "alice");

    expect((await edit("alice", 3, { categoryId: "home" })).status).toBe(409);
    expect(await stored()).toMatchObject({ categoryId: null });
  });
});

describe("a stale edit is still refused", () => {
  test("once the task is deleted, by the repo as by the route", async () => {
    await taskRepo.remove("trip", "alice");

    expect((await edit("alice", 2, { title: "Trip to Rome" })).status).toBe(404);
    expect(await taskRepo.updateAll(["trip"], at(2), { title: "Trip to Rome" }, "alice")).toEqual(
      [],
    );
    expect(await stored()).toMatchObject({ title: "Trip" });
  });

  test("whole, when its sender may no longer make one part of it", async () => {
    await edit("alice", 3, { description: "Book flights" });

    const late = await edit("bob", 2, { title: "Trip to Rome", categoryId: null });

    expect(late.status).toBe(403);
    expect(await stored()).toMatchObject({ title: "Trip" });
  });

  test("when its sender was taken off the task meanwhile, or may now only view it", async () => {
    await edit("alice", 3, { description: "Book flights" });
    await taskShareRepo.insert(
      { id: "to-bob", taskId: "trip", sharedWithUserId: "bob", permission: "view" },
      "alice",
    );
    expect((await edit("bob", 2, { title: "Trip to Rome" })).status).toBe(403);

    await taskShareRepo.remove("to-bob", "alice");
    expect((await edit("bob", 2, { title: "Trip to Rome" })).status).toBe(404);
    expect(await stored()).toMatchObject({ title: "Trip" });
  });
});

test("ticking several at once saves each one whose status nobody changed later", async () => {
  await addTask("renamed");
  await addTask("reopened", { status: "done", completedAt: at(1) });
  await addTask("untouched");
  await addTask("ticked");
  await edit("alice", 3, { title: "Renamed" }, "renamed");
  await edit("alice", 3, { status: "in_progress" }, "reopened");
  await edit("alice", 3, { status: "done", completedAt: at(3) }, "ticked");

  const { status, body } = await put("alice", "/status", {
    ids: ["renamed", "reopened", "untouched", "ticked"],
    status: "done",
    updatedAt: at(2),
  });

  expect(status).toBe(200);
  const { updated, refused } = body as unknown as { updated: Row[]; refused: { id: string }[] };
  expect(updated).toMatchObject([
    { id: "renamed", title: "Renamed", status: "done", completedAt: at(2) },
    { id: "untouched", status: "done", completedAt: at(2), updatedAt: at(2) },
    { id: "ticked", status: "done", completedAt: at(3), updatedAt: at(3) },
  ]);
  expect(updated[0]!.updatedAt > at(3)).toBe(true);
  expect(refused).toMatchObject([{ id: "reopened", status: 409 }]);
  expect(await stored("reopened")).toMatchObject({ status: "in_progress", completedAt: null });
});

describe("who's told of a stale edit", () => {
  test("hears only the part of it that was saved", async () => {
    await edit("alice", 3, { title: "Holiday" });
    vi.mocked(sendNotification).mockClear();

    await edit("alice", 2, { title: "Trip to Rome", description: "Book flights" });

    expect(sendNotification).toHaveBeenCalledOnce();
    expect(sendNotification).toHaveBeenCalledWith(
      "bob",
      expect.objectContaining({ taskTitle: "Holiday", changes: "new description" }),
    );
  });

  test("isn't told it was assigned to them when a later choice of someone else stands", async () => {
    await taskShareRepo.insert(
      { id: "to-carol", taskId: "trip", sharedWithUserId: "carol" },
      "alice",
    );
    await edit("alice", 3, { assigneeId: "carol" });
    vi.mocked(sendNotification).mockClear();

    const late = await edit("alice", 2, { assigneeId: "bob", description: "Book flights" });

    expect(late.body).toMatchObject({ assigneeId: "carol", description: "Book flights" });
    expect(vi.mocked(sendNotification).mock.calls.map(([to, { type }]) => [to, type])).toEqual([
      ["bob", "task-updated"],
      ["carol", "task-updated"],
    ]);
  });
});
