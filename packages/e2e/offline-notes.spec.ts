import { test, expect, type Page } from "./fixtures";
import { addNote, addTask, newId, uploadImage } from "./helpers/api";
import { startsWith, taskRow } from "./helpers/app";
import { listenLive } from "./helpers/live";

// Nothing on the list page reads notes or attachments: only an open task and Search do.

const goOffline = (page: Page) =>
  page.route("**/api/**", (route) => route.abort("internetdisconnected"));

const savedLists = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open("newtab-todo-snapshot");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const keys = db.transaction("queries").objectStore("queries").getAllKeys();
          keys.onsuccess = () => {
            db.close();
            resolve(keys.result.map(String));
          };
        };
      }),
  );

const ALL_LISTS = [
  "tasks",
  "categories",
  "notes",
  "contacts",
  "attachments",
  "messages",
  "threadReads",
];

const openTask = async (page: Page, title: string) => {
  await taskRow(page, title)
    .getByRole("button", { name: startsWith(title) })
    .click();
  const sheet = page.getByRole("dialog", { name: title, exact: true });
  await expect(sheet).toBeVisible();
  return sheet;
};

test("a task's notes and files show offline, though it was never opened online", async ({
  user1Page: page,
  user1Auth,
}) => {
  // An open page would hear of the note and load the list for it
  await page.goto("about:blank");
  const title = `Never opened ${newId().slice(0, 8)}`;
  const task = await addTask(user1Auth.token, { title });
  await addNote(user1Auth.token, task.id, "Gate B12, seat 14C");
  await uploadImage(user1Auth.token, task.id);
  await listenLive(page).open();
  await expect.poll(() => savedLists(page)).toEqual(expect.arrayContaining(ALL_LISTS));

  await goOffline(page);
  await page.reload({ waitUntil: "domcontentloaded" });
  const sheet = await openTask(page, title);
  await expect(sheet.getByText("Gate B12, seat 14C")).toBeVisible();
  await expect(sheet.getByRole("group", { name: "Attachments" })).toBeVisible();
});
