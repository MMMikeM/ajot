import { expect, test } from "vite-plus/test";
import { tasksLeaving } from "~/lib/list-members";
import type { Category, Task } from "~/lib/types";

const list = {
  id: "home",
  userId: "alice",
  collaborators: [{ userId: "bob" }, { userId: "carol" }],
} as Category;
const lists = new Map([[list.id, list]]);

const task = (id: string, userId: string, extra: object = {}) =>
  ({ id, userId, parentId: null, categoryId: null, shares: [], ...extra }) as unknown as Task;
const inHome = { categoryId: "home" };
const sharedWith = (userId: string) => ({
  shares: [{ sharedWithUserId: userId, permission: "edit", categoryId: null }],
});

const tasks = [
  task("alices", "alice", inHome),
  task("bobs-subtask-of-alices", "bob", { parentId: "alices" }),
  task("bobs", "bob", inHome),
  task("alices-subtask-of-bobs", "alice", { parentId: "bobs" }),
  task("bobs-subtask-of-bobs", "bob", { parentId: "bobs" }),
  task("bobs-shared-with-alice", "bob", { ...inHome, ...sharedWith("alice") }),
  task("carols", "carol", inHome),
  task("alices-shared-with-bob", "alice", { ...inHome, ...sharedWith("bob") }),
  task("bobs-elsewhere", "bob", sharedWith("alice")),
];

const leaving = (leaverId: string, viewerId: string) => {
  const { gone, moved } = tasksLeaving(tasks, lists, { listId: "home", leaverId, viewerId });
  return { gone: gone.map((t) => t.id), moved: moved.map((t) => t.id) };
};

test("a list's owner stops seeing the tasks of whoever they remove, unless shared with them", () => {
  expect(leaving("bob", "alice")).toEqual({
    gone: ["bobs", "bobs-subtask-of-bobs"],
    moved: ["bobs-shared-with-alice"],
  });
});

test("whoever leaves a list keeps their own tasks, and those shared with them", () => {
  expect(leaving("bob", "bob")).toEqual({
    gone: ["alices", "carols"],
    moved: ["bobs", "bobs-shared-with-alice"],
  });
});
