import { test, expect, type Page } from "./fixtures";
import {
  addCollaborator,
  addList,
  addTask,
  apiRequest,
  newId,
  newList,
  tasksOf,
} from "./helpers/api";
import { createCategory, taskRow } from "./helpers/app";
import type { AuthResult } from "./helpers/auth";
import { listenLive } from "./helpers/live";
import { openList } from "./helpers/mock-api";

type List = { id: string; userId: string; name: string; collaborators: { userId: string }[] };

const unique = (name: string) => `${name} ${newId().slice(0, 8)}`;

const listsOf = (token: string) => apiRequest<List[]>("GET", "/api/categories", undefined, token);
const membersOf = async (token: string, name: string) =>
  (await listsOf(token)).find((list) => list.name === name)?.collaborators.map((c) => c.userId);

test.beforeEach(async ({ user1Auth, user2Auth }) => {
  for (const { token, userId } of [user1Auth, user2Auth]) {
    const own = (await listsOf(token)).filter((list) => list.userId === userId);
    await Promise.all(
      own.map(({ id }) => apiRequest("DELETE", "/api/categories", { id, tasks: "delete" }, token)),
    );
  }
});

const pill = (page: Page, name: string) =>
  page.getByTestId("category-sidebar").locator(".group\\/pill").filter({ hasText: name });

const openOptions = async (page: Page, name: string) => {
  await pill(page, name).hover();
  await pill(page, name).getByRole("button", { name: "List options" }).click();
};

const shareSheet = (page: Page) => page.getByRole("dialog", { name: "Share list" });
const addSomeone = (page: Page) => shareSheet(page).getByRole("combobox", { name: "Add someone" });

const openShareSheet = async (page: Page, name: string) => {
  await openOptions(page, name);
  await page.getByTestId("category-share-btn").click();
  await expect(shareSheet(page)).toBeVisible();
};

const memberRow = (page: Page, { username }: { username: string }) =>
  shareSheet(page)
    .locator('[class*="group/row"]')
    .filter({ has: page.getByText(`@${username}`, { exact: true }) });

const pick = async (page: Page, { username }: { username: string }) => {
  await addSomeone(page).click();
  await page.getByRole("option", { name: `(@${username})` }).click();
  await expect(memberRow(page, { username })).toBeVisible();
};

const remove = async (page: Page, person: { username: string }) => {
  await memberRow(page, person).hover();
  await memberRow(page, person).getByRole("button", { name: "Remove" }).click();
  await expect(memberRow(page, person)).toHaveCount(0);
};

// By regex, since a string ignores case, so "Shared with Bob" would match "Not shared with Bob" too
const toast = (page: Page, text: string) =>
  page.locator("[data-toast-undo]", { hasText: new RegExp(text) });
const pressUndo = (page: Page, text: string) =>
  toast(page, text).getByRole("button", { name: "Undo" }).click();

/** A refusal, as a screen reader hears it. */
const told = (page: Page, text: string) => page.getByRole("alert").filter({ hasText: text });

/** What the server answered about who's in a list, in order. */
const recordAnswers = (page: Page) => {
  const answers: string[] = [];
  page.on("response", (response) => {
    const [, what] =
      /^\/api\/categories\/[^/]+\/collaborators(?:\/[^/]+)?(\/restore)?$/.exec(
        new URL(response.url()).pathname,
      ) ?? [];
    if (!/\/collaborators/.test(response.url())) return;
    answers.push(`${response.request().method()}${what ?? ""} ${response.status()}`);
  });
  return answers;
};

/** Alice's list, open on her page, shared with Bob, holding a task of each of theirs. */
const openSharedList = async (page: Page, alice: AuthResult, bob: AuthResult) => {
  const name = unique("Ours");
  const { id } = await addList(alice.token, name);
  await addCollaborator(alice.token, id, bob.username);
  const alices = await addTask(alice.token, { title: unique("Alice's"), categoryId: id });
  const bobs = await addTask(bob.token, { title: unique("Bob's"), categoryId: id });
  await listenLive(page).open(`/list/${id}`);
  await expect(taskRow(page, bobs.title)).toBeVisible();
  return { id, name, alices, bobs };
};

test.describe("sharing a list", () => {
  test("made a moment ago waits for the list's own add", async ({
    user1Page: page,
    user1Auth: alice,
    user2Auth: bob,
  }) => {
    let letAddThrough = () => {};
    const held = new Promise<void>((resolve) => (letAddThrough = resolve));
    await page.route("**/api/categories", async (route) => {
      if (route.request().method() === "POST") await held;
      await route.continue();
    });
    const name = unique("Just made");
    await createCategory(page, name, "sidebar");
    await openShareSheet(page, name);
    await pick(page, bob);
    letAddThrough();

    await expect.poll(() => membersOf(alice.token, name)).toEqual([bob.userId]);
    await expect(memberRow(page, bob)).toBeVisible();
    await expect(page.getByText(/Not shared with|no longer exists/)).toHaveCount(0);
  });

  test("offline shows at once, and is sent on reconnecting", async ({
    user1Page: page,
    user1Auth: alice,
    user2Auth: bob,
  }) => {
    const name = unique("Shared offline");
    await addList(alice.token, name);
    await listenLive(page).open();
    await openShareSheet(page, name);
    await expect(addSomeone(page)).toBeVisible();

    await page.context().setOffline(true);
    await pick(page, bob);
    expect(await membersOf(alice.token, name)).toEqual([]);
    await page.context().setOffline(false);

    await expect.poll(() => membersOf(alice.token, name)).toEqual([bob.userId]);
    await expect(memberRow(page, bob)).toBeVisible();
  });

  test("offline can be undone before it's sent", async ({
    user1Page: page,
    user1Auth: alice,
    user2Auth: bob,
  }) => {
    const name = unique("Not shared after all");
    await addList(alice.token, name);
    await listenLive(page).open();
    await openShareSheet(page, name);
    await expect(addSomeone(page)).toBeVisible();
    const answers = recordAnswers(page);

    await page.context().setOffline(true);
    await pick(page, bob);
    await pressUndo(page, `Shared with ${bob.name}`);
    await expect(memberRow(page, bob)).toHaveCount(0);
    await page.context().setOffline(false);

    await expect.poll(() => answers, { timeout: 15_000 }).toEqual(["POST 200", "DELETE 200"]);
    expect(await membersOf(alice.token, name)).toEqual([]);
    await expect(memberRow(page, bob)).toHaveCount(0);
  });

  test("with someone the server refuses takes only them back out, and says why once", async ({
    user1Page: page,
    user1Auth: alice,
    user2Auth: bob,
  }) => {
    const name = unique("Half refused");
    await addList(alice.token, name);
    const contacts = await apiRequest<{ contactUser: { id: string; username: string } }[]>(
      "GET",
      "/api/contacts",
      undefined,
      alice.token,
    );
    const other = contacts.find(({ contactUser }) => contactUser.id !== bob.userId)!.contactUser;
    const error = "Only your contacts can be added.";
    await page.route("**/collaborators", (route) =>
      (route.request().postDataJSON() as { username: string }).username === bob.username
        ? route.fulfill({ status: 400, json: { error } })
        : route.continue(),
    );
    await listenLive(page).open();
    await openShareSheet(page, name);
    await expect(addSomeone(page)).toBeVisible();

    await page.context().setOffline(true);
    await pick(page, bob);
    await pick(page, other);
    await page.context().setOffline(false);

    await expect(told(page, `Not shared with ${bob.name}. ${error}`)).toHaveCount(1);
    await expect(toast(page, `Not shared with ${bob.name}. ${error}`)).toBeVisible();
    await expect(toast(page, `Shared with ${bob.name}`)).toHaveCount(0);
    await expect.poll(() => membersOf(alice.token, name)).toEqual([other.id]);
    await expect(page.getByRole("alert")).toHaveCount(1);
    await expect(memberRow(page, other)).toBeVisible();
    await expect(memberRow(page, bob)).toHaveCount(0);
  });

  test("says so when undoing it is refused, with the sheet closed", async ({
    user1Page: page,
    user1Auth: alice,
    user2Auth: bob,
  }) => {
    const name = unique("Stays shared");
    await addList(alice.token, name);
    const error = "Only the list's owner can do that.";
    await page.route("**/collaborators/*", (route) =>
      route.fulfill({ status: 403, json: { error } }),
    );
    await listenLive(page).open();
    await openShareSheet(page, name);
    await pick(page, bob);
    await page.keyboard.press("Escape");
    await expect(shareSheet(page)).toHaveCount(0);

    await pressUndo(page, `Shared with ${bob.name}`);

    await expect(told(page, `Still shared with ${bob.name}. ${error}`)).toHaveCount(1);
    expect(await membersOf(alice.token, name)).toEqual([bob.userId]);
  });
});

test.describe("removing someone from a list", () => {
  test("offline takes their tasks too, and Undo brings it all back", async ({
    user1Page: page,
    user1Auth: alice,
    user2Auth: bob,
  }) => {
    const { name, alices, bobs } = await openSharedList(page, alice, bob);
    await openShareSheet(page, name);
    const answers = recordAnswers(page);

    await page.context().setOffline(true);
    await remove(page, bob);
    await expect(taskRow(page, bobs.title)).toHaveCount(0);
    await expect(taskRow(page, alices.title)).toBeVisible();
    await pressUndo(page, `Removed ${bob.name}`);
    await expect(memberRow(page, bob)).toBeVisible();
    await expect(taskRow(page, bobs.title)).toBeVisible();
    await page.context().setOffline(false);

    await expect
      .poll(() => answers, { timeout: 15_000 })
      .toEqual(["DELETE 200", "POST/restore 200"]);
    expect(await membersOf(alice.token, name)).toEqual([bob.userId]);
    expect((await tasksOf(alice.token)).map((t) => t.id)).toContain(bobs.id);
    await expect(memberRow(page, bob)).toBeVisible();
    await expect(taskRow(page, bobs.title)).toBeVisible();
  });

  test("offline still holds once the server has it", async ({
    user1Page: page,
    user1Auth: alice,
    user2Auth: bob,
  }) => {
    const { name, alices, bobs } = await openSharedList(page, alice, bob);
    await openShareSheet(page, name);
    const answers = recordAnswers(page);

    await page.context().setOffline(true);
    await remove(page, bob);
    await page.context().setOffline(false);

    await expect.poll(() => answers, { timeout: 15_000 }).toEqual(["DELETE 200"]);
    expect(await membersOf(alice.token, name)).toEqual([]);
    const left = (await tasksOf(alice.token)).map((t) => t.id);
    expect(left).toContain(alices.id);
    expect(left).not.toContain(bobs.id);
    expect((await tasksOf(bob.token)).find((t) => t.id === bobs.id)?.categoryId).toBeNull();
    await page.waitForTimeout(500); // long enough for the refetch to bring back what it shouldn't
    await expect(memberRow(page, bob)).toHaveCount(0);
    await expect(taskRow(page, bobs.title)).toHaveCount(0);
    await expect(taskRow(page, alices.title)).toBeVisible();
  });

  test("that the server refuses brings them and their tasks back, and says why", async ({
    user1Page: page,
    user1Auth: alice,
    user2Auth: bob,
  }) => {
    const { name, bobs } = await openSharedList(page, alice, bob);
    const error = "Only the list's owner can do that.";
    let refuse = () => {};
    const held = new Promise<void>((resolve) => (refuse = resolve));
    await page.route("**/collaborators/*", async (route) => {
      await held;
      await route.fulfill({ status: 403, json: { error } });
    });
    await openShareSheet(page, name);
    await remove(page, bob);
    refuse();

    await expect(told(page, `Still shared with ${bob.name}. ${error}`)).toHaveCount(1);
    await expect(toast(page, `Removed ${bob.name}`)).toHaveCount(0);
    await expect(memberRow(page, bob)).toBeVisible();
    await expect(taskRow(page, bobs.title)).toBeVisible();
  });
});

test("answers lost on the way back don't undo or repeat a share, a removal or its Undo", async ({
  user1Page: page,
  user1Auth: alice,
  user2Auth: bob,
}) => {
  const name = unique("Lost answers");
  await addList(alice.token, name);
  await listenLive(page).open();
  const lost = new Set<string>();
  await page.route(/\/collaborators/, async (route) => {
    const request = `${route.request().method()} ${route.request().url()}`;
    if (lost.has(request)) return route.continue();
    lost.add(request);
    await route.fetch();
    await route.abort();
  });
  const answers = recordAnswers(page);
  await openShareSheet(page, name);

  await pick(page, bob);
  await remove(page, bob);
  await pressUndo(page, `Removed ${bob.name}`);
  await expect(memberRow(page, bob)).toBeVisible();

  await expect
    .poll(() => answers, { timeout: 20_000 })
    .toEqual(["POST 200", "DELETE 404", "POST/restore 200"]);
  expect(await membersOf(alice.token, name)).toEqual([bob.userId]);
  await expect(memberRow(page, bob)).toBeVisible();
  await expect(page.getByText(/Not shared with|Still shared with|Couldn't bring/)).toHaveCount(0);
});

test.describe("leaving a list", () => {
  const leave = async (page: Page, name: string) => {
    await openOptions(page, name);
    await page.getByText("Leave", { exact: true }).click();
  };

  test("works though its live event beats the answer", async ({
    user2Page: page,
    user1Auth: alice,
    user2Auth: bob,
  }) => {
    const name = unique("Left");
    const { id } = await addList(alice.token, name);
    await addCollaborator(alice.token, id, bob.username);
    const live = listenLive(page);
    await live.open();
    let answered = false;
    await page.route("**/collaborators/*", async (route) => {
      const response = await route.fetch();
      await live.expectHeard("categories.delete", id);
      await route.fulfill({ response });
      answered = true;
    });

    await leave(page, name);

    await expect.poll(() => answered).toBe(true);
    await page.waitForTimeout(500); // long enough for a failure to show
    await expect(page.getByText(/^Couldn't leave/)).toHaveCount(0);
    await expect(pill(page, name)).toHaveCount(0);
  });

  test("offline moves your tasks in it to your Inbox, and is sent on reconnecting", async ({
    user2Page: page,
    user1Auth: alice,
    user2Auth: bob,
  }) => {
    const { name, alices, bobs } = await openSharedList(page, alice, bob);

    await page.context().setOffline(true);
    await leave(page, name);
    await expect(pill(page, name)).toHaveCount(0);
    await page.getByTestId("category-sidebar").getByRole("button", { name: "Inbox" }).click();
    await expect(taskRow(page, bobs.title)).toBeVisible();
    await expect(taskRow(page, alices.title)).toHaveCount(0);
    await page.context().setOffline(false);

    await expect.poll(() => membersOf(alice.token, name)).toEqual([]);
    await expect(taskRow(page, bobs.title)).toBeVisible();
    await expect(page.getByText(/^Couldn't leave/)).toHaveCount(0);
  });

  test("keeps the list you have open when it's another you leave", async ({
    user2Page: page,
    user1Auth: alice,
    user2Auth: bob,
  }) => {
    const theirs = unique("Theirs");
    const { id } = await addList(alice.token, theirs);
    await addCollaborator(alice.token, id, bob.username);
    await apiRequest("POST", "/api/categories", newList("First", { sortOrder: "a0" }), bob.token);
    const second = newList("Second", { sortOrder: "a1" });
    await apiRequest("POST", "/api/categories", second, bob.token);
    const task = await addTask(bob.token, { title: unique("Open"), categoryId: second.id });
    await listenLive(page).open(`/list/${second.id}`);
    await expect(taskRow(page, task.title)).toBeVisible();

    await leave(page, theirs);

    await expect.poll(() => membersOf(alice.token, theirs)).toEqual([]);
    await expect(pill(page, theirs)).toHaveCount(0);
    await expect(taskRow(page, task.title)).toBeVisible();
  });

  test("that the server refuses brings it back open, and says why", async ({
    user2Page: page,
    user1Auth: alice,
    user2Auth: bob,
  }) => {
    const { name, alices, bobs } = await openSharedList(page, alice, bob);
    const error = "That didn't work.";
    await page.route("**/collaborators/*", (route) =>
      route.fulfill({ status: 403, json: { error } }),
    );

    await leave(page, name);

    await expect(told(page, `Couldn't leave “${name}”. ${error}`)).toHaveCount(1);
    await expect(taskRow(page, alices.title)).toBeVisible();
    await expect(taskRow(page, bobs.title)).toBeVisible();
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("Add someone is big enough to tap", async ({ page }) => {
    await openList(page);
    await page.getByTestId("category-nav-trigger").tap();
    const home = page.getByRole("button", { name: /^Home/ }).locator("..");
    await home.getByRole("button", { name: "List options" }).tap();
    await page.getByTestId("category-share-btn").tap();

    await expect(addSomeone(page)).toBeVisible();
    expect((await addSomeone(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });
});
