import { test, expect } from "./fixtures";
import { queuedEdits } from "./helpers/device";

// Signed out, the offline executor keeps mutations in its IDB outbox (a retriable
// error), so optimistic state replays on reload.

test("signed-out: task survives a page reload", async ({ page }) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#add-task-input", { timeout: 10000 });

  await page.fill("#add-task-input", "Reload survivor");
  await page.keyboard.press("Enter");

  await expect(page.getByText("Reload survivor")).toBeVisible({ timeout: 5000 });

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("#add-task-input", { timeout: 10000 });

  await expect(page.getByText("Reload survivor")).toBeVisible({ timeout: 8000 });
});

test("signed-out: a task added just before a reload survives it", async ({ page }) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#add-task-input", { timeout: 10000 });

  await page.fill("#add-task-input", "Added mid-reload");
  await page.keyboard.press("Enter");
  // No wait: the page unloads while the outbox's IndexedDB write may still be in flight
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("#add-task-input", { timeout: 10000 });

  await expect(page.getByText("Added mid-reload")).toBeVisible({ timeout: 8000 });
});

test("signed-out: task does NOT disappear immediately (no NonRetriableError rollback)", async ({
  page,
}) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#add-task-input", { timeout: 10000 });

  await page.fill("#add-task-input", "Should not vanish");
  await page.keyboard.press("Enter");

  await expect(page.getByText("Should not vanish")).toBeVisible({ timeout: 5000 });

  // Tried and turned away, signed out, which is when a NonRetriableError would roll it back
  await expect
    .poll(async () => (await queuedEdits(page)).map((edit) => edit.retryCount > 0))
    .toEqual([true]);
  await expect(page.getByText("Should not vanish")).toBeVisible();
});
