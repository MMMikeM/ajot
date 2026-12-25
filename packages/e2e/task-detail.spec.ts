import { test, expect, type Page } from "./fixtures";
import { createTask, tapAddLine } from "./helpers/app";
import { apiRequest, ensureMutualContacts } from "./helpers/api";
import { savedLists } from "./helpers/device";

const openFirstTaskDetail = async (page: Parameters<typeof createTask>[0]) => {
  await page.locator("[data-task-id]").first().click();
  await page.waitForSelector('[data-slot="drawer-content"]', { timeout: 5000 });
  // Brief settle — drawer animation
  await page.waitForTimeout(300);
};

/** Loaded, so the sheet has people to offer, offline too. */
const waitForContacts = (page: Page) =>
  expect.poll(async () => (await savedLists(page)).contacts).toContainEqual(expect.anything());

const drawer = (page: Parameters<typeof createTask>[0]) =>
  page.locator('[data-slot="drawer-content"]');

test.beforeEach(async ({ user1Auth }) => {
  type Task = { id: string; parentId: string | null };
  const tasks = await apiRequest<Task[]>("GET", "/api/tasks", undefined, user1Auth.token);
  // Top-level only: the server deletes subtasks with their parent
  // allSettled: parallel workers may have already deleted some tasks (404 is fine)
  await Promise.allSettled(
    tasks
      .filter((t) => !t.parentId)
      .map((t) => apiRequest("DELETE", "/api/tasks", { id: t.id }, user1Auth.token)),
  );
});

test.describe("task detail — functionality", () => {
  // Alice's contacts are her Bob and the account that invited her, so one is left to pick
  test("sharing with one contact leaves the rest to pick from, and sends one share", async ({
    user1Page: page,
    user1Auth,
    user2Auth,
  }) => {
    await ensureMutualContacts(user1Auth.token, user2Auth.token);
    await createTask(page, "Shared with Bob");
    await page.waitForSelector("[data-task-id]");
    await waitForContacts(page);
    await openFirstTaskDetail(page);
    await tapAddLine(drawer(page), "Share");

    const shares: unknown[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && new URL(request.url()).pathname === "/api/tasks/share")
        shares.push(request.postDataJSON());
    });
    await page.getByRole("option", { name: user2Auth.name }).click();

    const d = drawer(page);
    await expect(d.getByText(user2Auth.name, { exact: true })).toBeVisible();
    // Once the share comes back, the picker's items change without Bob
    await expect(d.getByRole("combobox", { name: "Share with" })).toBeVisible();
    // Goes out behind any second share the change set off
    const details = d.getByRole("textbox", { name: "Details" });
    const saved = page.waitForResponse(
      (res) => res.request().method() === "PUT" && new URL(res.url()).pathname === "/api/tasks",
    );
    await details.click();
    await details.fill("Written after sharing");
    await details.blur();
    await saved;
    expect(shares).toEqual([expect.objectContaining({ username: user2Auth.username })]);
    await expect(d.locator(".text-destructive")).toHaveCount(0);
  });

  type Shared = { title: string; shares: { sharedWithUserId: string }[] };
  const sharedWith = async (token: string, title: string) =>
    (await apiRequest<Shared[]>("GET", "/api/tasks", undefined, token))
      .find((t) => t.title === title)
      ?.shares.map((share) => share.sharedWithUserId);

  const pickToShareWith = async (page: Page, name: string) => {
    await openFirstTaskDetail(page);
    await tapAddLine(drawer(page), "Share");
    await page.getByRole("option", { name }).click();
    await expect(drawer(page).getByText(name, { exact: true })).toBeVisible();
  };

  test("a task shared before the server has it waits for its add", async ({
    user1Page: page,
    user1Auth,
    user2Auth,
  }) => {
    await waitForContacts(page);
    let letAddThrough = () => {};
    const held = new Promise<void>((resolve) => (letAddThrough = resolve));
    await page.route("**/api/tasks", async (route) => {
      if (route.request().method() === "POST") await held;
      await route.continue();
    });
    await createTask(page, "Shared at once");
    await pickToShareWith(page, user2Auth.name);
    letAddThrough();

    await expect
      .poll(() => sharedWith(user1Auth.token, "Shared at once"))
      .toEqual([user2Auth.userId]);
    await expect(drawer(page).getByText(user2Auth.name, { exact: true })).toBeVisible();
    await expect(page.getByText("Not shared with")).toHaveCount(0);
  });

  test("sharing offline shows at once, and can be taken back before it's sent", async ({
    user1Page: page,
    user1Auth,
    user2Auth,
  }) => {
    await createTask(page, "Shared offline");
    await expect.poll(() => sharedWith(user1Auth.token, "Shared offline")).toEqual([]);
    await waitForContacts(page);
    // The sheet's chunk too, which offline couldn't load
    await openFirstTaskDetail(page);
    await page.keyboard.press("Escape");
    await expect(drawer(page)).toHaveCount(0);
    const answers: string[] = [];
    page.on("response", (response) => {
      if (new URL(response.url()).pathname === "/api/tasks/share")
        answers.push(`${response.request().method()} ${response.status()}`);
    });
    await page.context().setOffline(true);
    await pickToShareWith(page, user2Auth.name);
    // Remove shows only while its row is hovered
    await drawer(page).getByText(user2Auth.name, { exact: true }).hover();
    await drawer(page).getByRole("button", { name: "Remove" }).click();
    await expect(drawer(page).getByRole("button", { name: "Remove" })).toHaveCount(0);
    await page.context().setOffline(false);

    await expect.poll(() => answers, { timeout: 15_000 }).toEqual(["POST 200", "DELETE 200"]);
    expect(await sharedWith(user1Auth.token, "Shared offline")).toEqual([]);
  });

  test("a share the server refuses is taken back, and says why", async ({
    user1Page: page,
    user2Auth,
  }) => {
    await waitForContacts(page);
    const error = "Only your contacts can be added.";
    await page.route("**/api/tasks/share", (route) =>
      route.fulfill({ status: 400, json: { error } }),
    );
    await createTask(page, "Refused");
    await openFirstTaskDetail(page);
    await tapAddLine(drawer(page), "Share");
    await page.getByRole("option", { name: user2Auth.name }).click();

    await expect(page.getByRole("alert")).toHaveText(`Not shared with ${user2Auth.name}. ${error}`);
    await expect(drawer(page).getByRole("button", { name: "Remove" })).toHaveCount(0);
  });

  test("the title and details save when they lose focus", async ({
    user1Page: page,
    user1Auth,
  }) => {
    await createTask(page, "Original title");
    await page.waitForSelector("[data-task-id]");
    await openFirstTaskDetail(page);

    const d = drawer(page);
    await d.getByRole("textbox", { name: "Title" }).fill("Updated title");
    const details = d.getByRole("textbox", { name: "Details" });
    await details.click();
    await details.fill("My description");
    await details.blur();

    type Task = { title: string; description: string | null };
    await expect
      .poll(async () =>
        (await apiRequest<Task[]>("GET", "/api/tasks", undefined, user1Auth.token)).map((t) => [
          t.title,
          t.description,
        ]),
      )
      .toContainEqual(["Updated title", "My description"]);
  });
});

test.describe("addresses", () => {
  const addTask = (token: string, title: string) => {
    const now = new Date().toISOString();
    const task = { id: crypto.randomUUID(), userId: "", title, createdAt: now, updatedAt: now };
    return apiRequest<{ id: string }>("POST", "/api/tasks", task, token);
  };

  test("a task's address opens it over the list", async ({ user1Page: page, user1Auth }) => {
    const task = await addTask(user1Auth.token, "Linked task");
    await page.goto(`/task/${task.id}`);
    await expect(drawer(page).getByRole("textbox", { name: "Title" })).toHaveValue("Linked task");

    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator("[data-task-id]").getByText("Linked task")).toBeVisible();
  });

  test("an address for a task that's gone lands on the list", async ({ user1Page: page }) => {
    await page.goto("/task/no-such-task");
    await expect(page).toHaveURL(/\/$/);
    await expect(drawer(page)).toHaveCount(0);
  });
});
