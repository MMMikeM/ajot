import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { eq } from "drizzle-orm";
import { db } from "./client";
import * as notificationQueueRepo from "./notification-queue.repo";
import { notificationQueue, tasks, users } from "./schema";
import { refusing } from "./test-client";

vi.mock("./client", () => import("./test-client"));

const rows = () =>
  db.query.notificationQueue.findMany({
    columns: { id: true, userId: true, type: true, taskId: true, scheduledFor: true, sentAt: true },
    orderBy: { scheduledFor: "asc" },
  });

const setDueDate = (dueDate: string | null) =>
  db.update(tasks).set({ dueDate }).where(eq(tasks.id, "t1"));

beforeEach(async () => {
  await db.delete(notificationQueue);
  await db.delete(tasks);
  await db.delete(users);
  await db
    .insert(users)
    .values(["alice", "bob"].map((id) => ({ id, name: id, username: id, passwordHash: "x" })));
  await db.insert(tasks).values({ id: "t1", userId: "alice", title: "Pay rent" });
});

describe("scheduling a task's reminder", () => {
  const schedule = async (dueDate: string | null) => {
    await setDueDate(dueDate);
    await notificationQueueRepo.scheduleReminders(["t1"]);
  };

  test("adds none for a task with no due date", async () => {
    await schedule(null);
    expect(await rows()).toEqual([]);
  });

  test("keeps one already sent, and adds the next beside it", async () => {
    await schedule("2026-11-01");
    const [sent] = await notificationQueueRepo.claimDueReminders("2026-11-01T09:00:00.000Z");
    await schedule("2026-11-08");
    expect(await rows()).toMatchObject([
      { id: sent!.id, scheduledFor: "2026-11-01", sentAt: "2026-11-01T09:00:00.000Z" },
      { scheduledFor: "2026-11-08", sentAt: null },
    ]);
  });
});

describe("cancelling a task's reminder", () => {
  test("drops the unsent one once the task has no due date", async () => {
    await setDueDate("2026-11-01");
    await notificationQueueRepo.scheduleReminders(["t1"]);
    await setDueDate(null);
    await notificationQueueRepo.cancelReminders(["t1"]);
    expect(await rows()).toEqual([]);
  });

  test("keeps it if the task has been given a due date since", async () => {
    await setDueDate("2026-11-01");
    await notificationQueueRepo.scheduleReminders(["t1"]);
    await notificationQueueRepo.cancelReminders(["t1"]);
    expect(await rows()).toMatchObject([{ scheduledFor: "2026-11-01", sentAt: null }]);
  });
});

describe("claiming the reminders due", () => {
  const at = "2026-11-01T09:00:00.000Z";

  beforeEach(async () => {
    await setDueDate("2026-11-01");
    await notificationQueueRepo.scheduleReminders(["t1"]);
  });

  test("hands each to this run or the next, though reading its task fails", async () => {
    const reading = vi
      .spyOn(db.query.tasks, "findMany")
      .mockRejectedValueOnce(new Error("lost the connection"));
    const thisRun = await notificationQueueRepo.claimDueReminders(at).catch(() => []);
    const nextRun = await notificationQueueRepo.claimDueReminders(at);
    reading.mockRestore();
    expect([...thisRun, ...nextRun]).toHaveLength(1);
  });

  test("marks one whose task is done or deleted, without handing it out", async () => {
    const title = `Pay "rent"\n🏠`;
    await db.update(tasks).set({ title }).where(eq(tasks.id, "t1"));
    const other = { userId: "alice", title: "Other", dueDate: "2026-11-01" };
    await db.insert(tasks).values([
      { ...other, id: "done", status: "done" },
      { ...other, id: "deleted", deletedAt: at },
    ]);
    await notificationQueueRepo.scheduleReminders(["done", "deleted"]);

    expect(await notificationQueueRepo.claimDueReminders(at)).toMatchObject([
      { userId: "alice", task: { id: "t1", title, dueDate: "2026-11-01" } },
    ]);
    expect((await rows()).map((row) => row.sentAt)).toEqual([at, at, at]);
  });

  test("released after the task got a new reminder, stays marked", async () => {
    const [claimed] = await notificationQueueRepo.claimDueReminders(at);
    await setDueDate("2026-11-08");
    await notificationQueueRepo.scheduleReminders(["t1"]);
    await notificationQueueRepo.releaseReminders([claimed!.id], at);
    expect(await rows()).toMatchObject([
      { id: claimed!.id, sentAt: at },
      { scheduledFor: "2026-11-08", sentAt: null },
    ]);
  });
});

describe("claiming the day's digests", () => {
  const morning = "2026-10-28T08:00:00.000Z";
  const userIdsOf = (claims: { userId: string }[]) => claims.map((claim) => claim.userId).sort();

  test("passes over a user who's gone, and claims the rest", async () => {
    const claimed = await notificationQueueRepo.claimDigests(
      ["alice", "deleted", "bob"],
      "2026-10-28",
      morning,
    );
    expect(userIdsOf(claimed)).toEqual(["alice", "bob"]);
  });

  test("a claim for many people that fails partway leaves them all to the next run", async () => {
    const many = Array.from({ length: 401 }, (_, i) => `user-${i}`);
    await db
      .insert(users)
      .values(many.map((id) => ({ id, name: id, username: id, passwordHash: "x" })));
    const claim = () => notificationQueueRepo.claimDigests(many, "2026-10-28", morning);
    await refusing(["INSERT ON notification_queue WHEN NEW.user_id = 'user-400'"], () =>
      expect(claim()).rejects.toThrow(),
    );
    expect(userIdsOf(await claim())).toEqual([...many].sort());
  });
});
