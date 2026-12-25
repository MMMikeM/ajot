import { test, expect, type Page } from "./fixtures";
import { taskRow as row } from "./helpers/app";
import { openList } from "./helpers/mock-api";

const hide = (page: Page, hidden: boolean) =>
  page.evaluate(`(() => {
    if (${hidden}) {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    } else {
      delete document.hidden;
      delete document.visibilityState;
    }
    document.dispatchEvent(new Event("visibilitychange"));
  })()`);

/** Not one already closing, which is still in the page while it slides away. */
const openToast = (page: Page) =>
  page.locator("[data-toast-undo]:not([data-ending-style])", {
    hasText: "“Pick up dry cleaning” done",
  });

// Longer than any toast stays, on the page's own clock
const wait = (page: Page) => page.clock.fastForward(20_000);

test.beforeEach(({ page }) => page.clock.install());

test("waits while the page is hidden, as when switching apps", async ({ page }) => {
  await openList(page);
  await row(page, "Pick up dry cleaning").getByRole("checkbox").click();
  const toast = openToast(page);
  await expect(toast).toBeVisible();

  await hide(page, true);
  await wait(page);
  await hide(page, false);
  await expect(toast).toBeVisible();
  await wait(page);
  await expect(toast).toHaveCount(0);
});

test("pauses without sending the window a blur or focus of its own", async ({ page }) => {
  await openList(page);
  // As iOS returning to the app: no window focus event, and the document reports no focus
  await page.evaluate(`(() => {
    window.__focusEvents = 0;
    const count = (e) => { if (e.target === window) window.__focusEvents++; };
    window.addEventListener("blur", count, true);
    window.addEventListener("focus", count, true);
    document.hasFocus = () => false;
  })()`);
  await row(page, "Pick up dry cleaning").getByRole("checkbox").click();
  const toast = openToast(page);
  await expect(toast).toBeVisible();
  await hide(page, true);
  await hide(page, false);
  expect(await page.evaluate("window.__focusEvents")).toBe(0);
  await wait(page);
  await expect(toast).toHaveCount(0);
});

test("stays paused while the page shows but another window has focus", async ({ page }) => {
  // As on Android in split screen, with the other app focused
  await openList(page);
  await row(page, "Pick up dry cleaning").getByRole("checkbox").click();
  const toast = openToast(page);
  await expect(toast).toBeVisible();

  await page.evaluate(() => window.dispatchEvent(new FocusEvent("blur")));
  await hide(page, true);
  await hide(page, false);
  await wait(page);
  await expect(toast).toBeVisible();

  await page.evaluate(() => window.dispatchEvent(new FocusEvent("focus")));
  await wait(page);
  await expect(toast).toHaveCount(0);
});
