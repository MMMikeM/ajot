import { test, expect, type Page } from "./fixtures";
import { addTask, apiRequest, newId } from "./helpers/api";
import { createTask, taskRow } from "./helpers/app";
import { listenLive } from "./helpers/live";

// A change reaches a page live or as its own edit, never by a fetch, and must be on the device
// the next time the app opens with no connection.

const ownTitle = (what: string) => `${what} ${newId().slice(0, 8)}`;

const openLive = async (page: Page) => {
  // The stream the fixture's page is still opening would count as this one's
  await page.goto("about:blank");
  await listenLive(page).open();
};

const goOffline = (page: Page) =>
  page.route("**/api/**", (route) => route.abort("internetdisconnected"));

const reopenOffline = async (page: Page) => {
  await goOffline(page);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("#add-task-input");
};

/** Until then a reload shows an edit from the outbox, saved or not. */
const outboxEmptied = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<number>((resolve, reject) => {
            const journaled = Object.keys(localStorage).filter((key) =>
              key.startsWith("outbox-journal:"),
            ).length;
            const open = indexedDB.open("offline-transactions");
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
              const db = open.result;
              const count = db.transaction("transactions").objectStore("transactions").count();
              count.onsuccess = () => {
                db.close();
                resolve(journaled + count.result);
              };
            };
          }),
      ),
    )
    .toBe(0);

test("a task added online is there when the app is reopened offline", async ({
  user1Page: page,
}) => {
  await openLive(page);
  const title = ownTitle("Added here");
  await createTask(page, title);
  await expect(taskRow(page, title)).toBeVisible();
  await outboxEmptied(page);
  await page.waitForTimeout(500);

  await reopenOffline(page);
  await expect(taskRow(page, title)).toBeVisible();
});

test("a task deleted online stays gone when the app is reopened offline", async ({
  user1Page: page,
  user1Auth,
}) => {
  const title = ownTitle("Deleted here");
  await addTask(user1Auth.token, { title });
  await openLive(page);
  await taskRow(page, title).hover();
  await taskRow(page, title).getByRole("button", { name: "Delete task" }).click();
  await expect(taskRow(page, title)).toHaveCount(0);
  await outboxEmptied(page);
  await page.waitForTimeout(500);

  await reopenOffline(page);
  await expect(page.locator("[data-task-id]").first()).toBeVisible();
  await expect(taskRow(page, title)).toHaveCount(0);
});

test("another device's changes are there when the app is reopened offline", async ({
  user1Page: page,
  user1Auth,
}) => {
  const before = await addTask(user1Auth.token, { title: ownTitle("Old name") });
  await openLive(page);
  const added = ownTitle("Added elsewhere");
  const renamed = ownTitle("New name");
  await addTask(user1Auth.token, { title: added });
  await apiRequest(
    "PUT",
    "/api/tasks",
    { id: before.id, title: renamed, updatedAt: new Date().toISOString() },
    user1Auth.token,
  );
  await expect(taskRow(page, added)).toBeVisible();
  await expect(taskRow(page, renamed)).toBeVisible();
  await page.waitForTimeout(500);

  await reopenOffline(page);
  await expect(taskRow(page, added)).toBeVisible();
  await expect(taskRow(page, renamed)).toBeVisible();
});

test("a change that arrives just as the app closes is there when it's reopened offline", async ({
  user1Page: page,
  user1Auth,
}) => {
  await openLive(page);
  await goOffline(page);
  const title = ownTitle("Just in time");
  await page.evaluate((expected) => {
    new MutationObserver(() => {
      if (document.body.textContent?.includes(expected)) location.reload();
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  }, title);
  const reloaded = page.waitForEvent("domcontentloaded");
  // The stream opened before the connection went is still up, so this reaches the page
  await addTask(user1Auth.token, { title });
  await reloaded;
  await page.waitForSelector("#add-task-input");
  await expect(taskRow(page, title)).toBeVisible();
});
