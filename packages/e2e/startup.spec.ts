import { test, expect } from "./fixtures";
import { taskRow as row } from "./helpers/app";
import { savedLists } from "./helpers/device";
import { dueLabel, openList } from "./helpers/mock-api";

test("tasks saved on the device show before a slow server answers", async ({ page }) => {
  await openList(page);
  await expect
    .poll(async () => (await savedLists(page)).tasks)
    .toContainEqual(expect.objectContaining({ title: expect.stringMatching(/^Book flights/) }));
  let asked = false;
  await page.route("**/api/tasks", () => {
    asked = true;
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(row(page, "Book flights")).toBeVisible();
  // Only the saved list could have shown it: the server was asked and never answered
  await expect.poll(() => asked).toBe(true);
});

test("the app still starts when IndexedDB is refused, as with site data blocked", async ({
  page,
}) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    };
  });
  await openList(page);
  await expect(row(page, "Book flights")).toBeVisible();
});

test("due dates and the detail sheet work where the browser lacks Temporal", async ({ page }) => {
  await page.addInitScript(() => {
    delete (globalThis as { Temporal?: unknown }).Temporal;
  });
  const errors: Error[] = [];
  page.on("pageerror", (err) => errors.push(err));
  const polyfill = page.waitForRequest(/temporal-polyfill|global\.esm/);
  await openList(page);
  await polyfill;

  await expect(row(page, "Renew passport")).toContainText(await dueLabel(page, -3));
  await row(page, "Call the plumber")
    .getByRole("button", { name: /^Call the plumber/ })
    .click();
  await expect(page.locator('[data-slot="drawer-content"]')).toBeVisible();
  expect(errors).toEqual([]);
});
