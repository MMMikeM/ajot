import { beforeAll, describe, expect, test, vi } from "vite-plus/test";
import * as taskRepo from "../db/task.repo";
import * as userRepo from "../db/user.repo";
import { sendNotification } from "../notify";
import { notificationRoutes } from "./notifications";
import { taskRoutes } from "./tasks";

// vi.mock runs before this file's imports, so the database it builds can only be imported there
const sqlite = await vi.hoisted(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  return new DatabaseSync(":memory:");
});
vi.mock("../db/client", async () => {
  const { fileURLToPath } = await import("node:url");
  const { drizzle } = await import("drizzle-orm/node-sqlite");
  const { migrate } = await import("../db/migrator");
  const { relations } = await import("../db/schema");
  const db = drizzle({ client: sqlite, relations });
  await migrate(db, fileURLToPath(new URL("../../drizzle", import.meta.url)));
  const inTransaction = async (run: (tx: typeof db) => unknown) => {
    sqlite.exec("BEGIN");
    try {
      const result = await run(db);
      sqlite.exec("COMMIT");
      return result;
    } catch (err) {
      sqlite.exec("ROLLBACK");
      throw err;
    }
  };
  return { db, inTransaction };
});
vi.mock("../auth", () => ({
  extractToken: () => "token",
  validateSession: async () => "alice",
}));
vi.mock("../notify", () => ({
  sendNotification: vi.fn(),
  getUserName: vi.fn(async () => "Alice"),
}));
vi.mock("../broadcast", () => ({ broadcast: vi.fn(), broadcastAll: vi.fn() }));

const PAST = "2026-01-01";
const FUTURE = "2099-01-01";

const request = async (method: "POST" | "PUT", body: object) => {
  const res = await taskRoutes.request("/", {
    method,
    headers: { authorization: "Bearer token", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.status;
};

const send = async (method: "POST" | "PUT", body: object) =>
  expect(await request(method, body)).toBe(200);

let clock = Date.parse("2026-01-01T00:00:00.000Z");
const stamp = () => new Date((clock += 1_000)).toISOString();

const create = (id: string, dueDate?: string) => {
  const at = stamp();
  return send("POST", { id, userId: "alice", title: id, createdAt: at, updatedAt: at, dueDate });
};

const setDueDate = (id: string, dueDate: string | null) =>
  send("PUT", { id, updatedAt: stamp(), dueDate });

/** Runs the cron, and returns the reminders it sent, as their task and due date. */
const remindersSent = async () => {
  vi.mocked(sendNotification).mockClear();
  vi.stubEnv("CRON_SECRET", "cron");
  const res = await notificationRoutes.request("/process", {
    method: "POST",
    headers: { authorization: "Bearer cron" },
  });
  expect(res.status).toBe(200);
  return vi
    .mocked(sendNotification)
    .mock.calls.flatMap(([, payload]) =>
      payload.type === "reminder-due" ? [`${payload.taskId} ${payload.dueDate}`] : [],
    );
};

beforeAll(async () => {
  await userRepo.insert({ id: "alice", name: "Alice", username: "alice", passwordHash: "x" });
});

describe("a task's reminder", () => {
  test("isn't again when a create is retried after it went out", async () => {
    await create("retried", PAST);
    expect(await remindersSent()).toEqual([`retried ${PAST}`]);
    await create("retried", PAST);
    expect(await remindersSent()).toEqual([]);
  });

  test("moves with the due date", async () => {
    await create("moved", FUTURE);
    await setDueDate("moved", PAST);
    expect(await remindersSent()).toEqual([`moved ${PAST}`]);
  });

  test("goes with the due date", async () => {
    await create("cleared", PAST);
    await setDueDate("cleared", null);
    expect(await remindersSent()).toEqual([]);
  });

  test("once sent, isn't sent again for the same date picked again", async () => {
    await create("again", PAST);
    expect(await remindersSent()).toEqual([`again ${PAST}`]);
    await setDueDate("again", PAST);
    expect(await remindersSent()).toEqual([]);
  });
});

describe("a due date whose reminder can't be written", () => {
  const whileRemindersFail = async (run: () => Promise<void>) => {
    for (const write of ["INSERT", "UPDATE"])
      sqlite.exec(`CREATE TRIGGER refuse_${write} BEFORE ${write} ON notification_queue
        BEGIN SELECT RAISE(ABORT, 'no reminders today'); END`);
    await run();
    for (const write of ["INSERT", "UPDATE"]) sqlite.exec(`DROP TRIGGER refuse_${write}`);
  };

  test("isn't saved either, so sending the edit again sets both", async () => {
    await create("rent", FUTURE);
    const edit = { id: "rent", updatedAt: stamp(), dueDate: PAST };

    await whileRemindersFail(async () => expect(await request("PUT", edit)).toBe(500));

    await send("PUT", edit);
    expect(await remindersSent()).toEqual([`rent ${PAST}`]);
  });

  test("isn't added either, so sending the new task again sets both", async () => {
    const at = stamp();
    const task = { id: "tax", userId: "alice", title: "Tax", createdAt: at, updatedAt: at };

    await whileRemindersFail(async () =>
      expect(await request("POST", { ...task, dueDate: PAST })).toBe(500),
    );

    expect((await taskRepo.findWithAccess("tax")).task).toBeUndefined();
    await send("POST", { ...task, dueDate: PAST });
    expect(await remindersSent()).toEqual([`tax ${PAST}`]);
  });
});
