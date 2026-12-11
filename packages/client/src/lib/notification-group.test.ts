import { expect, test } from "vite-plus/test";
import type { ShownNotification } from "@newtab-todo/shared/push-payload";
import { toNotification } from "@newtab-todo/shared/push-payload";
import { addToGroup, withEarlierShown, type Group } from "~/lib/notification-group";

const completed = (title: string, id = "t1"): ShownNotification => ({
  title: "Chrys",
  body: `Completed "${title}"`,
  url: `/task/${id}`,
  tag: `task:${id}`,
});
const changes: ShownNotification = {
  title: "Ajot",
  body: "Your lists were updated",
  url: "/",
  tag: "changes",
};

const after = (...shown: ShownNotification[]) =>
  shown.reduce<ReturnType<typeof addToGroup> | undefined>(
    (group, next) => addToGroup(group?.group as Group | undefined, next),
    undefined,
  )!;

test("'Your lists were updated' shows alone, never beside the rest", () => {
  expect(after(changes).body).toBe("Your lists were updated");
  expect(after(changes, completed("A"))).toMatchObject({ title: "Chrys", body: 'Completed "A"' });
  expect(after(completed("A"), changes)).toMatchObject({ title: "Chrys", body: 'Completed "A"' });
});

const listed = (changed: Parameters<typeof toNotification>[0] & { type: "changes" }) =>
  toNotification(changed)!;
const milk = { id: "t1", model: "tasks", action: "insert", name: "Milk" } as const;
const bread = { id: "t2", model: "tasks", action: "update", name: "Bread" } as const;

test("changes say what changed, and by whom when it wasn't you", () => {
  expect(listed({ type: "changes", changed: [milk], more: 0 })).toMatchObject({
    title: "Synced",
    body: "1 change",
  });
  expect(listed({ type: "changes", changed: [milk, bread], more: 3 }).body).toBe("5 changes");
  expect(
    listed({
      type: "changes",
      changed: [
        { ...bread, by: "Sam" },
        { id: "t3", model: "tasks", action: "delete", by: "Sam" },
      ],
      more: 0,
    }),
  ).toMatchObject({ title: "Sam", body: 'Edited "Bread" · removed a task' });
  expect(listed({ type: "changes", changed: [milk, { ...bread, by: "Sam" }], more: 3 }).body).toBe(
    'You: Added "Milk"\nSam: Edited "Bread" · and 3 more',
  );
});

test("a change listed shows beside the rest, grouped", () => {
  const listing = listed({ type: "changes", changed: [milk], more: 0 });
  expect(after(completed("A"), listing).body).toBe('Synced: 1 change\nChrys: Completed "A"');
});

test("changes list what the notification they replace did, grouped or not", () => {
  const first = listed({ type: "changes", changed: [milk], more: 0 });
  const next = listed({
    type: "changes",
    changed: [bread, { ...milk, action: "update" }],
    more: 0,
  });
  // The same task changed again is still one change
  const merged = "2 changes";

  expect(withEarlierShown(next, [{ url: "/", changes: first.changes }]).body).toBe(merged);
  expect(withEarlierShown(next, [{ group: after(completed("A"), first).group }]).body).toBe(merged);
  expect(withEarlierShown(next, [{ url: "/task/t9" }]).body).toBe(next.body);

  const theirs = listed({ type: "changes", changed: [{ ...bread, by: "Sam" }], more: 0 });
  const mine = listed({ type: "changes", changed: [bread], more: 0 });
  expect(withEarlierShown(mine, [{ url: "/", changes: theirs.changes }])).toMatchObject({
    title: "Synced",
    body: "1 change",
  });
});

test("a message quotes the ones before it on the same task, grouped or not", () => {
  const message = (text: string, by = "Sam", taskId = "t1") =>
    toNotification({ type: "message", taskId, taskTitle: "Passport", said: [{ by, text }] })!;
  const first = message("Got the forms");
  const next = message("Need your number");

  expect(withEarlierShown(next, [{ url: first.url, thread: first.thread }])).toMatchObject({
    title: "Sam · Passport",
    body: "Got the forms\nNeed your number",
  });
  expect(withEarlierShown(next, [{ group: after(completed("A"), first).group }]).body).toBe(
    "Got the forms\nNeed your number",
  );
  expect(withEarlierShown(message("Hi", "Sam", "t2"), [{ thread: first.thread }]).body).toBe("Hi");
  expect(withEarlierShown(message("On it", "Chrys"), [{ thread: first.thread }])).toMatchObject({
    title: "Passport",
    body: "Sam: Got the forms\nChrys: On it",
  });
});
