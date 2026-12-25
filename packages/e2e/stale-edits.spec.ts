import type { Route } from "@playwright/test";
import { test, expect, type Page } from "./fixtures";
import {
  addList,
  addNote,
  addTask,
  apiRequest,
  newId,
  notesOf,
  now,
  shareTask,
  tasksOf,
  type ApiTask,
} from "./helpers/api";
import { startsWith, taskRow } from "./helpers/app";
import { listenLive } from "./helpers/live";

const unique = (name: string) => `${name} ${newId().slice(0, 8)}`;

const openTask = async (page: Page, title: string) => {
  await taskRow(page, title)
    .getByRole("button", { name: startsWith(title) })
    .click();
  return {
    title: page.getByRole("textbox", { name: "Title" }),
    details: page.getByRole("textbox", { name: "Details" }),
  };
};

const changeElsewhere = (token: string, id: string, fields: object) =>
  apiRequest<ApiTask>("PUT", "/api/tasks", { id, updatedAt: now(), ...fields }, token);

const storedTask = async (token: string, id: string) =>
  (await tasksOf(token)).find((task) => task.id === id);

test("a rename made offline is kept when someone sets the date and details meanwhile", async ({
  user1Page: page,
  user1Auth,
  user2Auth,
}) => {
  const task = await addTask(user1Auth.token, { title: unique("Trip") });
  await shareTask(user1Auth.token, task.id, user2Auth.username);
  await listenLive(page).open();
  const field = await openTask(page, task.title);
  const unreachable = (route: Route) => route.abort("internetdisconnected");
  await page.route("**/api/**", unreachable);
  await page.context().setOffline(true);

  const renamed = `${task.title} to Rome`;
  await field.title.fill(renamed);
  await field.title.press("Enter");
  await expect(taskRow(page, renamed)).toBeAttached();
  const theirs = { dueDate: "2027-01-01T09:00", description: "Fly on Friday" };
  await changeElsewhere(user2Auth.token, task.id, theirs);
  await page.unroute("**/api/**", unreachable);
  await page.context().setOffline(false);

  await expect(field.details).toHaveValue("Fly on Friday");
  await expect
    .poll(() => storedTask(user1Auth.token, task.id))
    .toMatchObject({ title: renamed, ...theirs });
  await expect(field.title).toHaveValue(renamed);
});

test.describe("on a device whose clock is two minutes slow", () => {
  test.beforeEach(({ user1Page: page }) =>
    page.addInitScript(() => {
      const Real = Date;
      const slowBy = 120_000;
      globalThis.Date = new Proxy(Real, {
        construct: (target, args) =>
          args.length > 0 ? Reflect.construct(target, args) : new target(target.now() - slowBy),
        get: (target, key) =>
          key === "now" ? () => target.now() - slowBy : Reflect.get(target, key),
      });
    }),
  );

  test("renaming a task someone has just renamed is kept", async ({
    user1Page: page,
    user1Auth,
  }) => {
    const task = await addTask(user1Auth.token, { title: unique("Bins") });
    const live = listenLive(page);
    await live.open();
    const theirs = `${task.title}, recycling`;
    await changeElsewhere(user1Auth.token, task.id, { title: theirs });
    const field = await openTask(page, theirs);

    const mine = `${task.title}, garden waste`;
    await field.title.fill(mine);
    await field.title.press("Enter");

    await expect.poll(async () => (await storedTask(user1Auth.token, task.id))?.title).toBe(mine);
    await expect(field.title).toHaveValue(mine);
  });

  test("renaming a list just added is kept", async ({ user1Page: page, user1Auth }) => {
    const name = unique("Home");
    const list = await addList(user1Auth.token, name);
    await listenLive(page).open();
    const sidebar = page.getByTestId("category-sidebar");
    const pill = sidebar.locator(".group\\/pill").filter({ hasText: name });

    await pill.hover();
    await pill.getByRole("button", { name: "List options" }).click();
    await page
      .getByRole("button", { name: "Rename", exact: true })
      .evaluate((el) => (el as HTMLElement).click());
    const renamed = `${name} jobs`;
    await sidebar.locator('input[type="text"]').fill(renamed);
    await page.keyboard.press("Enter");

    await expect
      .poll(async () => {
        const lists = await apiRequest<{ id: string; name: string }[]>(
          "GET",
          "/api/categories",
          undefined,
          user1Auth.token,
        );
        return lists.find((l) => l.id === list.id)?.name;
      })
      .toBe(renamed);
    await expect(sidebar.getByText(renamed)).toBeVisible();
  });

  test("editing a note just written is kept", async ({ user1Page: page, user1Auth }) => {
    const task = await addTask(user1Auth.token, { title: unique("Boiler") });
    const note = await addNote(user1Auth.token, task.id, "Serial number is on the back");
    await listenLive(page).open();
    await openTask(page, task.title);

    await page.getByRole("button", { name: startsWith("Edit note") }).click();
    await page.getByRole("textbox", { name: "Note" }).fill("Serial number is underneath");
    await page.getByRole("textbox", { name: "Note" }).blur();

    await expect
      .poll(async () => (await notesOf(user1Auth.token)).find((n) => n.id === note.id)?.content)
      .toBe("Serial number is underneath");
    await expect(page.getByText("Serial number is underneath")).toBeVisible();
  });
});
