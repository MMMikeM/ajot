import { grants } from "@newtab-todo/shared/task-access";
import { holders, type CategoriesById } from "~/lib/task-holders";
import type { Category, Task } from "~/lib/types";

export type ListMember = Category["collaborators"][number];

// A list made on another device arrives without its collaborators until the next fetch
type Members = ListMember[] | null | undefined;

export const withoutMember = (members: Members, userId: string) =>
  (members ?? []).filter((member) => member.userId !== userId);

export const withMember = (members: Members, member: ListMember) => [
  ...withoutMember(members, member.userId),
  member,
];

type Leaving = { listId: string; leaverId: string; viewerId: string };

/**
 * What the server does to a list's tasks as someone leaves it (`leave` in
 * `category-collaborator.repo.ts`), as `viewerId` sees it: the leaver's go to the leaver's Inbox.
 * `moved` are those the viewer still sees there, `gone` every task they no longer see.
 */
export const tasksLeaving = (
  tasks: Task[],
  lists: CategoriesById,
  { listId, leaverId, viewerId }: Leaving,
) => {
  const list = lists.get(listId);
  const listsAfter = new Map(lists);
  if (!list || leaverId === viewerId) listsAfter.delete(listId);
  else
    listsAfter.set(listId, {
      ...list,
      collaborators: withoutMember(list.collaborators, leaverId),
    });

  const byId = new Map(tasks.map((task) => [task.id, task]));
  const moves = (task: Task) => task.userId === leaverId && task.categoryId === listId;
  const after = (task: Task) => (moves(task) ? { ...task, categoryId: null } : task);
  const sees = (held: CategoriesById, task: Task, parent?: Task) =>
    grants(holders(task, held, parent)).some((grant) => grant.userId === viewerId);
  const goes = (task: Task) => {
    const parent = task.parentId ? byId.get(task.parentId) : undefined;
    return sees(lists, task, parent) && !sees(listsAfter, after(task), parent && after(parent));
  };
  return { gone: tasks.filter(goes), moved: tasks.filter((task) => moves(task) && !goes(task)) };
};
