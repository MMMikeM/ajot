import { OpenAPIHono } from "@hono/zod-openapi";
import { beforeAll, expect, test, vi } from "vite-plus/test";
import { NotFoundError } from "../db/errors";
import * as taskRepo from "../db/task.repo";
import * as userRepo from "../db/user.repo";
import { rejectInvalidInput } from "./openapi-schemas";
import { taskRoutes } from "./tasks";

// vi.mock runs before this file's imports, so the database it builds can only be imported there
vi.mock("../db/client", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { fileURLToPath } = await import("node:url");
  const { drizzle } = await import("drizzle-orm/node-sqlite");
  const { migrate } = await import("../db/migrator");
  const { relations } = await import("../db/schema");
  const memory = drizzle({ client: new DatabaseSync(":memory:"), relations });
  await migrate(memory, fileURLToPath(new URL("../../drizzle", import.meta.url)));
  return { db: memory, inTransaction: (run: (tx: typeof memory) => unknown) => run(memory) };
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

const api = new OpenAPIHono({ defaultHook: rejectInvalidInput }).route("/", taskRoutes);

const send = (method: "POST" | "PUT", body: object) =>
  api.request("/", {
    method,
    headers: { authorization: "Bearer token", "content-type": "application/json" },
    body: JSON.stringify(body),
  });

let clock = Date.parse("2026-01-01T00:00:00.000Z");
const stamp = () => new Date((clock += 1_000)).toISOString();

const add = (id: string, dueDate: string | null) => {
  const at = stamp();
  return send("POST", { id, userId: "alice", title: id, createdAt: at, updatedAt: at, dueDate });
};
const setDueDate = (id: string, dueDate: string | null) =>
  send("PUT", { id, updatedAt: stamp(), dueDate });
const storedDueDate = async (id: string) => (await taskRepo.findListItem(id)).dueDate;

beforeAll(async () => {
  await userRepo.insert({ id: "alice", name: "Alice", username: "alice", passwordHash: "x" });
});

test.each(["banana", "2026-02-30", "2026-11-01T25:00", ""])(
  "a due date of %j is refused in words the app can show, and nothing is saved",
  async (dueDate) => {
    const refusal = { error: "That due date isn't a real date. Choose another." };
    const added = await add("refused", dueDate);
    expect(added.status).toBe(400);
    expect(await added.json()).toEqual(refusal);
    await expect(taskRepo.findListItem("refused")).rejects.toThrow(NotFoundError);

    expect((await add(`dated ${dueDate}`, "2026-11-01")).status).toBe(200);
    const changed = await setDueDate(`dated ${dueDate}`, dueDate);
    expect(changed.status).toBe(400);
    expect(await changed.json()).toEqual(refusal);
    expect(await storedDueDate(`dated ${dueDate}`)).toBe("2026-11-01");
  },
);

test("what the app's two date pickers send is saved as it is, and so is clearing it", async () => {
  expect((await add("picked", "2026-11-01")).status).toBe(200);
  expect(await storedDueDate("picked")).toBe("2026-11-01");
  expect((await setDueDate("picked", "2026-11-01T09:30")).status).toBe(200);
  expect(await storedDueDate("picked")).toBe("2026-11-01T09:30");
  expect((await setDueDate("picked", null)).status).toBe(200);
  expect(await storedDueDate("picked")).toBeNull();
});
