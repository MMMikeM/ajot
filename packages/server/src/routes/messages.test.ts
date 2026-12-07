import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import * as messageRepo from "../db/message.repo";
import { NotFoundError } from "../db/errors";
import { broadcast } from "../broadcast";
import { sendNotification } from "../notify";
import { requireTask } from "./task-users";
import { messageRoutes } from "./messages";

vi.mock("../auth", () => ({
  extractToken: () => "token",
  validateSession: async () => "bob",
}));
vi.mock("../db/client", () => ({ db: {}, inTransaction: vi.fn() }));
vi.mock("../db/message.repo", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  insert: vi.fn(async (row: object) => ({ row, fresh: true })),
  findOwn: vi.fn(),
}));
vi.mock("../db/user.repo", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  findName: vi.fn(async () => "Bob"),
}));
vi.mock("./task-users", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  requireTask: vi.fn(),
}));
vi.mock("../broadcast", () => ({ broadcast: vi.fn() }));
vi.mock("../notify", () => ({ sendNotification: vi.fn() }));

const at = "2026-12-02T09:00:00.000Z";
const message = { id: "m1", taskId: "t1", content: "Got the forms", createdAt: at, updatedAt: at };

const post = (body: object) =>
  messageRoutes.request("/", {
    method: "POST",
    headers: { authorization: "Bearer token", "content-type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => vi.clearAllMocks());

describe("writing on a task", () => {
  test("reaches everyone who can see it, as whoever is signed in", async () => {
    vi.mocked(requireTask).mockResolvedValueOnce({
      task: { title: "Passport", deletedAt: null },
      audience: ["alice", "bob"],
    } as never);
    const res = await post(message);
    expect(res.status).toBe(200);
    const sent = { ...message, userId: "bob", user: { id: "bob", name: "Bob" } };
    expect(await res.json()).toEqual(sent);
    expect(broadcast).toHaveBeenCalledWith(expect.anything(), "messages", "insert", sent, [
      "alice",
      "bob",
    ]);
    // Never to the writer's own devices
    expect(vi.mocked(sendNotification).mock.calls).toEqual([
      [
        "alice",
        {
          type: "message",
          taskId: "t1",
          taskTitle: "Passport",
          said: [{ by: "Bob", text: "Got the forms" }],
        },
      ],
    ]);
  });

  test("again, after a lost response, tells no one twice", async () => {
    vi.mocked(requireTask).mockResolvedValueOnce({
      task: { title: "Passport", deletedAt: null },
      audience: ["alice", "bob"],
    } as never);
    vi.mocked(messageRepo.insert).mockImplementationOnce(async (row) => ({
      row: row as never,
      fresh: false,
    }));
    const res = await post(message);
    expect(res.status).toBe(200);
    expect(broadcast).not.toHaveBeenCalled();
    expect(sendNotification).not.toHaveBeenCalled();
  });

  test("can't name someone else as its writer", async () => {
    const res = await post({ ...message, userId: "alice" });
    expect(res.status).toBe(400);
    expect(messageRepo.insert).not.toHaveBeenCalled();
  });

  test("that you can't see is refused like one that doesn't exist", async () => {
    vi.mocked(requireTask).mockRejectedValueOnce(new NotFoundError("task", "t1"));
    vi.mocked(messageRepo.findOwn).mockResolvedValueOnce(undefined);
    const res = await post(message);
    expect(res.status).toBe(404);
    expect(messageRepo.insert).not.toHaveBeenCalled();
  });

  test("again after losing the task gets the message back and tells no one", async () => {
    vi.mocked(requireTask).mockRejectedValueOnce(new NotFoundError("task", "t1"));
    vi.mocked(messageRepo.findOwn).mockResolvedValueOnce({ taskId: "t1" });
    const res = await post(message);
    expect(res.status).toBe(200);
    expect(broadcast).not.toHaveBeenCalled();
    expect(sendNotification).not.toHaveBeenCalled();
  });
});
