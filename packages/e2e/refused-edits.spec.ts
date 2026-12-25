import type { BrowserContext, Route } from "@playwright/test";
import { test, expect, type Page } from "./fixtures";
import {
  addList,
  addNote,
  addTask as addTaskByApi,
  apiRequest,
  newId,
  now,
  send,
  shareTask,
  tasksOf,
} from "./helpers/api";
import { startsWith } from "./helpers/app";
import { listenLive } from "./helpers/live";
import { mockApi, mockData } from "./helpers/mock-api";

// An edit the server refuses for good leaves the outbox, so the person has to hear of it.

test.use({ serviceWorkers: "block" });

const VIEW_ONLY = "This task is shared with you to view only.";
const GONE = "That task no longer exists.";
const PASSPORT = "Renew passport";

type Data = ReturnType<typeof mockData>;
type Refusal = { status: number; error?: string };

const row = (page: Page, title: string) =>
  page.locator("[data-task-id]", { hasText: title }).first();

const toast = (page: Page, text: string | RegExp) =>
  page.locator("[data-toast-undo]").filter({ hasText: text });

/** Long enough for a second telling, or one that shouldn't come, to have shown. */
const settle = (page: Page) => page.waitForTimeout(1500);

/** Refuses a write to the tasks as `refusalFor` says; where it says nothing, the mock answers. */
const refuseTasks = (page: Page, refusalFor: (method: string) => Refusal | undefined) =>
  page.route("**/api/tasks", (route) => {
    const request = route.request();
    if (request.method() === "GET") return route.fallback();
    const refusal = refusalFor(request.method());
    if (!refusal) return route.fallback();
    return route.fulfill({ status: refusal.status, json: { error: refusal.error } });
  });

const refuseEdits = (page: Page) =>
  refuseTasks(page, (method) => (method === "PUT" ? { status: 403, error: VIEW_ONLY } : undefined));

const openPage = async (context: BrowserContext, data: Data, refuse = refuseEdits) => {
  const page = await context.newPage();
  await mockApi(page, { data });
  await refuse(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[data-task-id]");
  return page;
};

const holdsLeadership = (page: Page) =>
  page.evaluate(
    `navigator.locks.query().then((s) => s.held.some((l) => l.name === "offline-executor-leader"))`,
  );

const openTwo = async (context: BrowserContext, refuse = refuseEdits) => {
  const data = mockData();
  const leader = await openPage(context, data, refuse);
  await expect.poll(() => holdsLeadership(leader)).toBe(true);
  return { leader, other: await openPage(context, data, refuse) };
};

const openTask = async (page: Page, title: string) => {
  await row(page, title)
    .getByRole("button", { name: startsWith(title) })
    .click();
  const sheet = page.getByRole("dialog", { name: title, exact: true });
  await expect(sheet).toBeVisible();
  return sheet;
};

const rename = async (page: Page, title: string, to: string) => {
  const sheet = await openTask(page, title);
  const field = sheet.getByRole("textbox", { name: "Title" });
  await field.fill(to);
  await field.press("Enter");
};

const deleteTask = async (page: Page, title: string) => {
  await row(page, title).hover();
  await row(page, title).getByRole("button", { name: "Delete task" }).click();
  await expect(row(page, title)).toHaveCount(0);
};

const setVisibility = (page: Page, state: "visible" | "hidden") =>
  page.evaluate((visibility) => {
    Object.defineProperty(document, "visibilityState", { value: visibility, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);

// page.route still answers while the context is offline, so the mocked API refuses too
const dropConnection = async (pages: Page[]) => {
  const refuse = (route: Route) => route.abort("internetdisconnected");
  for (const page of pages) await page.route("**/api/**", refuse);
  return async () => {
    for (const page of pages) {
      if (page.isClosed()) continue;
      await page.unroute("**/api/**", refuse);
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
    }
  };
};

test("a refused rename says which task it was and why, and shows the old title again", async ({
  context,
}) => {
  const page = await openPage(context, mockData());
  await rename(page, PASSPORT, "Renew both passports");

  await expect(
    toast(page, `Your change to “${PASSPORT}” wasn't saved. ${VIEW_ONLY}`),
  ).toBeVisible();
  await expect(page.getByRole("dialog", { name: PASSPORT, exact: true })).toBeVisible();
  await settle(page);
  await expect(toast(page, "wasn't saved")).toHaveCount(1);
});

test("a refused add says so", async ({ context }) => {
  const page = await openPage(context, mockData(), (p) =>
    refuseTasks(p, () => ({ status: 409, error: "Try adding it again." })),
  );
  await page.fill("#add-task-input", "Water the plants");
  await page.keyboard.press("Enter");
  await expect(toast(page, "Couldn't add “Water the plants”. Try adding it again.")).toBeVisible();
  await expect(row(page, "Water the plants")).toHaveCount(0);
});

test("a refused delete says so and brings the task back", async ({ context }) => {
  const page = await openPage(context, mockData(), (p) =>
    refuseTasks(p, () => ({ status: 403, error: "Only the task's owner can do that." })),
  );
  await deleteTask(page, PASSPORT);
  await expect(
    toast(page, `Couldn't delete “${PASSPORT}”. Only the task's owner can do that.`),
  ).toBeVisible();
  await expect(row(page, PASSPORT)).toBeVisible();
});

test("an edit refused after a reload is still told", async ({ context }) => {
  const page = await openPage(context, mockData());
  const reconnect = await dropConnection([page]);
  await rename(page, PASSPORT, "Renew both passports");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(row(page, "Renew both passports")).toBeVisible();

  await reconnect();
  await expect(toast(page, `Your change to “${PASSPORT}” wasn't saved.`)).toBeVisible({
    timeout: 15_000,
  });
  await settle(page);
  await expect(toast(page, "wasn't saved")).toHaveCount(1);
});

test("an edit another tab sent is told once, in one tab", async ({ context }) => {
  const { leader, other } = await openTwo(context);
  await rename(other, PASSPORT, "Renew both passports");

  const told = async () =>
    (await toast(leader, "wasn't saved").count()) + (await toast(other, "wasn't saved").count());
  await expect.poll(told).toBe(1);
  await settle(other);
  expect(await told()).toBe(1);
});

test("a refusal goes to the tab on screen, and the tab that sent the edit stays quiet", async ({
  context,
}) => {
  const { leader, other } = await openTwo(context);
  await setVisibility(leader, "hidden");
  await rename(other, PASSPORT, "Renew both passports");
  await expect(toast(other, "wasn't saved")).toBeVisible();

  await setVisibility(leader, "visible");
  await settle(leader);
  await expect(toast(leader, "wasn't saved")).toHaveCount(0);
});

test("a refusal no one was there to see is told when the app next opens", async ({ context }) => {
  const data = mockData();
  const page = await openPage(context, data);
  const reconnect = await dropConnection([page]);
  await rename(page, PASSPORT, "Renew both passports");
  await setVisibility(page, "hidden");
  const refused = page.waitForResponse((r) => r.request().method() === "PUT");
  await reconnect();
  await refused;
  await settle(page);
  await expect(toast(page, "wasn't saved")).toHaveCount(0);
  await page.close();

  const next = await openPage(context, data);
  await expect(
    toast(next, `Your change to “${PASSPORT}” wasn't saved. ${VIEW_ONLY}`),
  ).toBeVisible();

  await next.reload({ waitUntil: "domcontentloaded" });
  await expect(row(next, PASSPORT)).toBeVisible();
  await settle(next);
  await expect(toast(next, "wasn't saved")).toHaveCount(0);
});

test("several refused at once share one message", async ({ context }) => {
  const page = await openPage(context, mockData(), (p) =>
    refuseTasks(p, () => ({ status: 403, error: VIEW_ONLY })),
  );
  const reconnect = await dropConnection([page]);
  for (const title of ["Pack", "Water the plants", "Lock up", "Feed the cat"]) {
    await page.fill("#add-task-input", title);
    await page.keyboard.press("Enter");
    await expect(row(page, title)).toBeVisible();
  }

  await reconnect();
  await expect(
    toast(page, "4 changes weren't saved: “Pack”, “Water the plants”, and 2 more."),
  ).toBeVisible({ timeout: 15_000 });
  await settle(page);
  await expect(toast(page, /saved|Couldn't/)).toHaveCount(1);
});

const refuseShares = (page: Page) =>
  page.route("**/api/tasks/share", (route) =>
    route.fulfill({ status: 400, json: { error: "Only your contacts can be added." } }),
  );

const shareWithSarah = async (page: Page, title: string) => {
  const sheet = await openTask(page, title);
  await sheet.getByRole("button", { name: "Share", exact: true }).click();
  await page.getByRole("option", { name: "Sarah Murray" }).click();
};

test("a share refused after the page that made it reloaded is still told, once", async ({
  context,
}) => {
  const page = await openPage(context, mockData(), refuseShares);
  const reconnect = await dropConnection([page]);
  await shareWithSarah(page, PASSPORT);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(row(page, PASSPORT)).toBeVisible();

  await reconnect();
  await expect(
    toast(page, `Your change to “${PASSPORT}” wasn't saved. Only your contacts can be added.`),
  ).toBeVisible({ timeout: 15_000 });
  await settle(page);
  await expect(toast(page, "Only your contacts can be added.")).toHaveCount(1);
});

test("a share refused after the tab that made it closed is told in the one still open", async ({
  context,
}) => {
  const { leader, other } = await openTwo(context, refuseShares);
  const reconnect = await dropConnection([leader, other]);
  await shareWithSarah(other, PASSPORT);
  await expect(other.getByText("Sarah Murray").first()).toBeVisible();
  await other.close();

  await reconnect();
  await expect(toast(leader, `Your change to “${PASSPORT}” wasn't saved.`)).toBeVisible({
    timeout: 15_000,
  });
  await settle(leader);
  await expect(toast(leader, "Only your contacts can be added.")).toHaveCount(1);
});

test("a refused share is told once, by the task it was made on", async ({ context }) => {
  const { leader, other } = await openTwo(context, refuseShares);
  await shareWithSarah(other, PASSPORT);

  await expect(
    toast(other, "Not shared with Sarah Murray. Only your contacts can be added."),
  ).toBeVisible();
  await settle(other);
  await expect(toast(other, /shared|saved/)).toHaveCount(1);
  await expect(toast(leader, /shared|saved/)).toHaveCount(0);
});

test("deleting a task that's already gone says nothing, since it worked", async ({ context }) => {
  const page = await openPage(context, mockData(), (p) =>
    refuseTasks(p, (method) => (method === "DELETE" ? { status: 404, error: GONE } : undefined)),
  );
  const refused = page.waitForResponse((r) => r.request().method() === "DELETE");
  await deleteTask(page, PASSPORT);
  await refused;
  await settle(page);
  await expect(toast(page, "Couldn't delete")).toHaveCount(0);
  await expect(row(page, PASSPORT)).toHaveCount(0);
});

test("an edit whose task goes while it's being saved is sent once, and nothing says it failed", async ({
  user1Auth: alice,
  user2Auth: bob,
  user2Page: page,
}) => {
  const title = `Shared ${newId().slice(0, 8)}`;
  const task = await addTaskByApi(alice.token, { title });
  const share = await shareTask(alice.token, task.id, bob.username);
  const live = listenLive(page);
  await live.open();
  const answers: number[] = [];
  await page.route("**/api/tasks", async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    const answer = await route.fetch();
    answers.push(answer.status());
    if (answers.length === 1) {
      await apiRequest("DELETE", "/api/tasks/share", { id: share.id }, alice.token);
      await live.expectHeard("tasks.delete", task.id);
    }
    await route.fulfill({ response: answer });
  });

  await rename(page, title, `${title} renamed`);
  await expect.poll(() => answers.length).toBeGreaterThan(0);
  await settle(page);
  expect(answers).toEqual([200]);
  await expect(toast(page, "wasn't saved")).toHaveCount(0);
  const mine = await tasksOf(alice.token);
  expect(mine.find((t) => t.id === task.id)?.title).toBe(`${title} renamed`);
});

test.describe("an edit the server saved, but whose answer was lost, isn't called refused", () => {
  /** The server's answers to each PUT; the first never reaches the page, which sends it again. */
  const loseFirstAnswer = async (page: Page, path: string) => {
    const answers: number[] = [];
    await page.route(path, async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      const answer = await route.fetch();
      answers.push(answer.status());
      if (answers.length === 1) return route.abort("connectionreset");
      return route.fulfill({ response: answer });
    });
    return answers;
  };

  const expectSavedQuietly = async (page: Page, answers: number[]) => {
    await expect.poll(() => answers.length, { timeout: 15_000 }).toBe(2);
    await settle(page);
    await expect(toast(page, "wasn't saved")).toHaveCount(0);
    expect(answers).toEqual([200, 200]);
  };

  test("a list's new name", async ({ user1Auth: alice, user1Page: page }) => {
    const name = `List ${newId().slice(0, 8)}`;
    await addList(alice.token, name);
    await listenLive(page).open();
    const answers = await loseFirstAnswer(page, "**/api/categories");
    const listRow = page
      .locator("div")
      .filter({ has: page.getByRole("button", { name: startsWith(name) }) })
      .filter({ has: page.getByRole("button", { name: "List options" }) })
      .last();
    await listRow.hover();
    await listRow.getByRole("button", { name: "List options" }).click();
    await page.getByRole("button", { name: "Rename", exact: true }).click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(`${name} renamed`);
    await page.keyboard.press("Enter");
    await expectSavedQuietly(page, answers);
  });

  test("a note's new text", async ({ user1Auth: alice, user1Page: page }) => {
    const title = `Noted ${newId().slice(0, 8)}`;
    const task = await addTaskByApi(alice.token, { title });
    await addNote(alice.token, task.id, "First words");
    await listenLive(page).open();
    const answers = await loseFirstAnswer(page, "**/api/notes");
    const sheet = await openTask(page, title);
    await sheet.getByText("First words").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" and more");
    await page.keyboard.press("Tab");
    await expectSavedQuietly(page, answers);
  });

  test("a message's new words", async ({ user1Auth: alice }) => {
    const { token } = alice;
    const task = await addTaskByApi(token, { title: `Talked ${newId().slice(0, 8)}` });
    const id = newId();
    const sentAt = now();
    const message = { id, taskId: task.id, content: "On my way", createdAt: sentAt };
    await apiRequest("POST", "/api/messages", { ...message, updatedAt: sentAt }, token);

    const editedAt = now();
    const body = { id, content: "Nearly there", editedAt, updatedAt: editedAt };
    const edit = () => send("/api/messages", { method: "PUT", body, token });
    expect([(await edit()).status, (await edit()).status]).toEqual([200, 200]);
  });
});

test("an edit to a task you've lost meanwhile says it wasn't saved", async ({
  user1Auth: alice,
  user2Auth: bob,
  user2Page: page,
}) => {
  const title = `Shared ${newId().slice(0, 8)}`;
  const task = await addTaskByApi(alice.token, { title });
  const share = await shareTask(alice.token, task.id, bob.username);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(row(page, title)).toBeVisible();
  const reconnect = await dropConnection([page]);
  await rename(page, title, `${title} renamed`);
  await apiRequest("DELETE", "/api/tasks/share", { id: share.id }, alice.token);

  await reconnect();
  await expect(toast(page, `Your change to “${title}” wasn't saved. ${GONE}`)).toBeVisible({
    timeout: 15_000,
  });
});

test.describe("switching account", () => {
  const MIKE = { id: "u-mike", name: "Mike Murray", username: "mike" };
  const ALEX = { id: "u-alex", name: "Alex Doe", username: "alex" };

  const openAsMike = async (context: BrowserContext) => {
    await context.addInitScript(`(() => {
      if (localStorage.getItem("e2e-signed-in-once")) return;
      localStorage.setItem("e2e-signed-in-once", "1");
      localStorage.setItem("newtab-todo-token", "token-${MIKE.id}");
      localStorage.setItem("newtab-todo-user-id", "${MIKE.id}");
      localStorage.setItem("newtab-todo-user-info", ${JSON.stringify(JSON.stringify(MIKE))});
    })()`);
    const page = await context.newPage();
    await mockApi(page, { signedIn: false });
    await page.route("**/api/auth/login", (route) => {
      const { username } = route.request().postDataJSON() as { username: string };
      const account = username === ALEX.username ? ALEX : MIKE;
      return route.fulfill({
        json: { userId: account.id, token: `token-${account.id}`, ...account },
      });
    });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("[data-task-id]");
    return page;
  };

  const signOut = async (page: Page) => {
    await page.getByRole("button", { name: /^Sync settings/ }).click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  };

  const signIn = async (page: Page, { username }: { username: string }) => {
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByLabel("Username").fill(username);
    await page.getByLabel("Password").fill("password");
    await page.locator("form").getByRole("button", { name: "Sign in" }).click();
    await page.waitForSelector("#add-task-input");
  };

  /** Holds the first PUT until told what to answer. */
  const holdFirstEdit = async (page: Page) => {
    let answer: (refusal: Refusal) => void = () => {};
    const held = new Promise<Refusal>((resolve) => (answer = resolve));
    const sentAs: (string | undefined)[] = [];
    await page.route("**/api/tasks", async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      sentAs.push(route.request().headers().authorization);
      if (sentAs.length > 1) return route.fallback();
      const { status, error } = await held;
      return status < 400 ? route.fallback() : route.fulfill({ status, json: { error } });
    });
    return { sentAs, answer };
  };

  test("an Undo that takes several requests sends them all as the account that made it", async ({
    context,
  }) => {
    const page = await openAsMike(context);
    const { sentAs, answer } = await holdFirstEdit(page);
    const title = "Book flights for the October trip";
    await deleteTask(page, title);
    await toast(page, title).getByRole("button", { name: "Undo" }).click();
    await expect.poll(() => sentAs.length).toBe(1);

    await signOut(page);
    await signIn(page, ALEX);
    answer({ status: 200 });

    await expect.poll(() => sentAs.length).toBe(3);
    expect(sentAs).toEqual(Array(3).fill(`Bearer token-${MIKE.id}`));
    await expect(page.getByRole("button", { name: "Sign in" })).toHaveCount(0);
  });

  test("a refusal of the last account's edit waits for it, unseen by the next", async ({
    context,
  }) => {
    const page = await openAsMike(context);
    const { sentAs, answer } = await holdFirstEdit(page);
    await rename(page, PASSPORT, "Renew both passports");
    await expect.poll(() => sentAs.length).toBe(1);
    await page.keyboard.press("Escape");

    await signOut(page);
    await signIn(page, ALEX);
    answer({ status: 403, error: VIEW_ONLY });
    await settle(page);
    await expect(toast(page, "wasn't saved")).toHaveCount(0);

    await signOut(page);
    await signIn(page, MIKE);
    await expect(toast(page, `Your change to “${PASSPORT}” wasn't saved.`)).toBeVisible();
  });

  test("an edit the server turns away for being signed out is kept, and nothing says it failed", async ({
    context,
  }) => {
    const page = await openAsMike(context);
    const { sentAs, answer } = await holdFirstEdit(page);
    answer({ status: 401, error: "Unauthorized" });
    await rename(page, PASSPORT, "Renew both passports");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
    await settle(page);
    await expect(toast(page, "wasn't saved")).toHaveCount(0);

    await signIn(page, MIKE);
    await expect.poll(() => sentAs.length, { timeout: 15_000 }).toBe(2);
  });
});
