import { grants } from "@newtab-todo/shared/task-access";
import type { CurrentUser } from "~/lib/auth/signed-in";
import { holders, type CategoriesById } from "~/lib/task-holders";
import type { Category, Contact, Task } from "~/lib/types";

/**
 * The name of everyone whose things this device can show, by user id: you, your contacts, and
 * each list's members. A list's owner is one of your contacts, as is whoever shares a task with
 * you, since removing a contact takes you out of each other's lists and unshares the tasks between
 * you.
 */
export type People = ReadonlyMap<string, string>;

export const peopleFrom = (
  me: CurrentUser | null,
  contacts: readonly Contact[],
  lists: Iterable<Category>,
): People => {
  const names = new Map<string, string>();
  for (const list of lists)
    for (const c of list.collaborators ?? []) names.set(c.userId, c.user.name);
  for (const c of contacts) names.set(c.contactUserId, c.contactUser.name);
  if (me?.name) names.set(me.id, me.name);
  return names;
};

export const samePeople = (a: People | undefined, b: People | undefined) =>
  a === b || (!!a && !!b && a.size === b.size && [...a].every(([id, name]) => b.get(id) === name));

/** Undefined for someone no longer among your people, such as whoever made a subtask in a list
 * they've since left. */
export const ownerNameOf = (task: Task, people: People) => people.get(task.userId);

export type Person = { id: string; name: string };

export const firstName = (name: string) => name.trim().split(/\s+/)[0];

/** Everyone the task reaches besides its owner, through its shares or its list. */
export const peopleOnTask = (
  task: Task,
  lists: CategoriesById,
  people: People,
  parent?: Task,
): Person[] => {
  const root = parent ?? task;
  const category = root.categoryId ? lists.get(root.categoryId) : undefined;
  const names = new Map<string, string | undefined>(
    root.shares.map((s) => [s.sharedWithUserId, s.sharedWithUser.name]),
  );
  if (category) {
    names.set(category.userId, people.get(category.userId));
    for (const c of category.collaborators ?? []) names.set(c.userId, c.user.name);
  }
  return grants(holders(task, lists, parent)).flatMap(({ userId: id }) => {
    const name = names.get(id);
    return id !== root.userId && name ? [{ id, name }] : [];
  });
};

/** Who a task's conversation is with: everyone who can see it but you. */
export const othersOnThread = (
  task: Task,
  lists: CategoriesById,
  people: People,
  me: string | null,
  parent?: Task,
): Person[] => {
  const root = parent ?? task;
  const ownerName = ownerNameOf(root, people);
  return [
    ...(ownerName ? [{ id: root.userId, name: ownerName }] : []),
    ...peopleOnTask(task, lists, people, parent),
  ].filter((person) => person.id !== me);
};
