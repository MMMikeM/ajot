import { test, expect, type Page } from "./fixtures";
import { startsWith, taskRow } from "./helpers/app";
import { MOCK_SARAH, mockApi, mockData, openList, shareWith } from "./helpers/mock-api";

// What someone using a keyboard or a screen reader meets: where focus goes, what the keys do, and
// whether two controls can be told apart by name. /api is mocked.

const token = (id: string, name: string) => ({
  id,
  userId: "u-mike",
  name,
  hint: "x9Qa",
  canWrite: true,
  expiresAt: "2027-11-06T10:00:00.000Z",
  lastUsedAt: null,
  createdAt: "2026-11-01T10:00:00.000Z",
});

const openSettings = async (page: Page, { refuseRevoke = false, refuseMake = false } = {}) => {
  await mockApi(page);
  let tokens = [token("tok-1", "Work laptop"), token("tok-2", "Home desktop")];
  const made: { days?: number }[] = [];
  await page.route("**/api/mcp/tokens**", async (route) => {
    const request = route.request();
    if (request.method() === "GET") return route.fulfill({ json: tokens });
    if (request.method() === "POST") {
      if (refuseMake)
        return route.fulfill({ status: 500, json: { error: "Couldn't make it. Try again." } });
      made.push(request.postDataJSON());
      return route.fulfill({
        json: { ...token("tok-3", "Studio iMac"), token: "ajot_pat_not_a_real_one" },
      });
    }
    if (refuseRevoke)
      return route.fulfill({ status: 500, json: { error: "Couldn't revoke it. Try again." } });
    tokens = tokens.filter(({ id }) => !request.url().endsWith(id));
    return route.fulfill({ json: {} });
  });
  await page.goto("/settings", { waitUntil: "domcontentloaded" });
  await expect(page.getByText("Work laptop")).toBeVisible({ timeout: 15000 });
  return { made };
};

const revokeButtons = (page: Page) => page.getByRole("button", { name: /^Revoke/ });

const askToRevoke = async (page: Page, index = 0) => {
  await revokeButtons(page).nth(index).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  return dialog;
};

test.describe("/ does nothing over an open dialog", () => {
  test("when deleting a list", async ({ page }) => {
    await openList(page);
    const work = page
      .getByTestId("category-sidebar")
      .locator(".group\\/pill")
      .filter({ hasText: "Work" });
    await work.hover();
    await work.getByRole("button", { name: "List options" }).click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();

    await page.keyboard.press("/");
    await expect(page).not.toHaveURL(/search/);
    await expect(dialog).toBeVisible();

    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await page.keyboard.press("/");
    await expect(page).toHaveURL(/search/);
  });

  test("when revoking a token in Settings", async ({ page }) => {
    await openSettings(page);
    const dialog = await askToRevoke(page);

    await page.keyboard.press("/");
    await expect(page).not.toHaveURL(/search/);
    await expect(dialog).toBeVisible();
  });
});

test.describe("revoking a token", () => {
  test("moves focus to Make a token, and names the token until the dialog has gone", async ({
    page,
  }) => {
    await openSettings(page);
    const dialog = await askToRevoke(page);
    await expect(dialog).toContainText("Revoke “Work laptop”?");
    const titles = await dialog.getByRole("heading").evaluateHandle((heading) => {
      const seen: string[] = [];
      new MutationObserver(() => seen.push(heading.textContent)).observe(heading, {
        childList: true,
        characterData: true,
        subtree: true,
      });
      return seen;
    });

    await dialog.getByRole("button", { name: "Revoke" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText("Work laptop")).toHaveCount(0);
    expect(await titles.jsonValue()).toEqual([]);
    await expect(page.getByRole("button", { name: "Make a token" })).toBeFocused();
  });

  test("moves focus to the section's heading while another token is being made", async ({
    page,
  }) => {
    await openSettings(page);
    await page.getByRole("button", { name: "Make a token" }).click();
    const dialog = await askToRevoke(page);
    await dialog.getByRole("button", { name: "Revoke" }).click();
    await expect(page.getByText("Work laptop")).toHaveCount(0);
    await expect(page.getByText("Connect Claude", { exact: true })).toBeFocused();
  });

  test("returns focus to the token's own button when it's cancelled", async ({ page }) => {
    await openSettings(page);
    const dialog = await askToRevoke(page, 1);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(revokeButtons(page).nth(1)).toBeFocused();
  });

  test("announces a refusal, and keeps it off the next token's dialog", async ({ page }) => {
    await openSettings(page, { refuseRevoke: true });
    const dialog = await askToRevoke(page);
    await dialog.getByRole("button", { name: "Revoke" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Couldn't revoke it. Try again.");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);

    await askToRevoke(page, 1);
    await expect(dialog).toContainText("Revoke “Home desktop”?");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
  });
});

test("a token that can't be made says so out loud", async ({ page }) => {
  await openSettings(page, { refuseMake: true });
  await page.getByRole("button", { name: "Make a token" }).click();
  await page.getByLabel("Token name").fill("Studio iMac");
  await page.getByRole("button", { name: "Make token" }).click();
  await expect(page.getByRole("alert")).toHaveText("Couldn't make it. Try again.");
});

test("the arrow keys choose how long a token lasts, and it's one Tab stop", async ({ page }) => {
  const { made } = await openSettings(page);
  await page.getByRole("button", { name: "Make a token" }).click();
  await page.getByLabel("Token name").fill("Studio iMac");
  const lasts = page.getByRole("radiogroup", { name: "Lasts" });
  await expect(lasts.getByRole("radio", { name: "1 year" })).toBeChecked();

  await page.getByRole("checkbox", { name: /^Read only/ }).focus();
  await page.keyboard.press("Tab");
  await expect(lasts.getByRole("radio", { name: "1 year" })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(lasts.getByRole("radio", { name: "90 days" })).toBeFocused();
  await expect(lasts.getByRole("radio", { name: "90 days" })).toBeChecked();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Make token" })).toBeFocused();

  // A click only chooses: it's inside the form, which has a submit button
  await lasts.getByRole("radio", { name: "30 days" }).click();
  await expect(lasts.getByRole("radio", { name: "30 days" })).toBeChecked();
  expect(made).toEqual([]);

  await page.getByRole("button", { name: "Make token" }).click();
  await expect(page.getByText("is ready")).toBeVisible();
  expect(made).toMatchObject([{ days: 30 }]);
});

test("the arrow keys move between assignees, and only the one picked is assigned", async ({
  page,
}) => {
  const data = mockData();
  const passport = data.tasks.find((t) => t.title === "Renew passport")!;
  const sam = data.contacts.find((c) => c.contactUser.name === "Sam Okafor")!.contactUser;
  passport.shares = [shareWith(passport.id, MOCK_SARAH), shareWith(passport.id, sam)];
  await mockApi(page, { data });
  const assigned: unknown[] = [];
  await page.route("**/api/tasks", async (route) => {
    const body = route.request().method() === "GET" ? null : route.request().postDataJSON();
    if (body && "assigneeId" in body) assigned.push(body.assigneeId);
    await route.fallback();
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await taskRow(page, "Renew passport")
    .getByRole("button", { name: startsWith("Renew passport") })
    .click();
  const sheet = page.getByRole("dialog", { name: "Renew passport", exact: true });
  await sheet.getByRole("button", { name: "Assign", exact: true }).click();
  const radio = (name: string) => sheet.getByRole("radio", { name });
  await expect(radio("Unassigned")).toBeChecked();

  await radio("Unassigned").focus();
  await page.keyboard.press("ArrowRight");
  await expect(radio("You")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(radio("Sarah Murray")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(radio("Sam Okafor")).toBeFocused();
  // Everyone passed on the way would be told they'd been assigned it
  await expect(radio("Unassigned")).toBeChecked();

  await page.keyboard.press("Space");
  await expect(radio("Sam Okafor")).toBeChecked();
  await expect.poll(() => assigned).toEqual([sam.id]);

  await page.keyboard.press("Tab");
  await expect(sheet.getByRole("radiogroup", { name: "Assignee" }).locator(":focus")).toHaveCount(
    0,
  );
});

test.describe("controls that repeat down a page are named after their row", () => {
  const namesOf = (page: Page, name: RegExp) =>
    page
      .getByRole("button", { name })
      .evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));

  test("in the sidebar, whose fields are labelled too", async ({ page }) => {
    await openList(page);
    expect(await namesOf(page, /^List options/)).toEqual([
      "List options for Work",
      "List options for Home",
      "List options for Groceries",
    ]);

    await page.getByRole("button", { name: "Add list" }).click();
    await expect(page.getByRole("textbox", { name: "New list name" })).toBeFocused();
    await page.keyboard.press("Tab");

    const work = page
      .getByTestId("category-sidebar")
      .locator(".group\\/pill")
      .filter({ hasText: "Work" });
    await work.hover();
    await work.getByRole("button", { name: "List options for Work" }).click();
    await page.getByRole("button", { name: "Rename" }).click();
    await expect(page.getByRole("textbox", { name: "List name", exact: true })).toBeFocused();
  });

  test("in People, a task's sharing and Settings", async ({ page }) => {
    await mockApi(page);
    await page.goto("/people", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Sarah Murray", { exact: true })).toBeVisible({ timeout: 15000 });
    expect(await namesOf(page, /^Remove/)).toEqual(["Remove Sam Okafor", "Remove Sarah Murray"]);

    await page.goto("/", { waitUntil: "domcontentloaded" });
    await taskRow(page, "Write a thank-you")
      .getByRole("button", { name: startsWith("Write a thank-you") })
      .click();
    await expect(page.getByRole("button", { name: "Remove Sarah Murray" })).toBeAttached();

    await openSettings(page);
    expect(await namesOf(page, /^Revoke/)).toEqual(["Revoke Work laptop", "Revoke Home desktop"]);
  });
});

test("a list picker's chevron turns while it's open", async ({ page }) => {
  await openList(page);
  await taskRow(page, "Pick up dry cleaning")
    .getByRole("button", { name: startsWith("Pick up dry cleaning") })
    .click();
  const picker = page.getByRole("combobox", { name: "List" });
  const chevron = picker.locator("svg");
  await expect(chevron).toHaveCSS("rotate", "none");
  await picker.click();
  await expect(chevron).toHaveCSS("rotate", "180deg");
});
