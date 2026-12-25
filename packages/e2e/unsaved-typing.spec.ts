import { test, expect, type Locator, type Page } from "./fixtures";
import {
  addList,
  addNote,
  addTask,
  apiRequest,
  newId,
  notesOf,
  now,
  send,
  shareTask,
  tasksOf,
  type ApiTask,
} from "./helpers/api";
import type { AuthResult } from "./helpers/auth";
import { startsWith, tapAddLine, taskRow } from "./helpers/app";
import { listenLive } from "./helpers/live";

const unique = (name: string) => `${name} ${newId().slice(0, 8)}`;

type ApiMessage = { id: string; taskId: string; content: string };
const messagesOf = (token: string) =>
  apiRequest<ApiMessage[]>("GET", "/api/messages", undefined, token);
const listsOf = (token: string) =>
  apiRequest<{ id: string; name: string }[]>("GET", "/api/categories", undefined, token);

const say = async (token: string, taskId: string, content: string) => {
  const message = { id: newId(), taskId, content, createdAt: now(), updatedAt: now() };
  await apiRequest("POST", "/api/messages", message, token);
  return message;
};

const edit = (token: string, path: string, id: string, fields: object) =>
  apiRequest("PUT", path, { id, updatedAt: now(), ...fields }, token);

const openSheet = async (page: Page, title: string) => {
  await taskRow(page, title)
    .getByRole("button", { name: startsWith(title) })
    .click();
  const sheet = page.getByRole("dialog", { name: title, exact: true });
  await expect(sheet).toBeVisible();
  return sheet;
};

const setPageHidden = (page: Page, hidden: boolean) =>
  page.evaluate((isHidden) => {
    if (isHidden)
      Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    else delete (document as { visibilityState?: unknown }).visibilityState;
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);

// What a field hears when its window loses the focus: it's still the page's focused element
const switchWindow = (field: Locator) =>
  field.evaluate((el) => el.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));

const sentBy = (page: Page, method: string, path: string) => {
  const bodies: Record<string, unknown>[] = [];
  page.on("request", (request) => {
    if (request.method() === method && new URL(request.url()).pathname === path)
      bodies.push(request.postDataJSON() as Record<string, unknown>);
  });
  return bodies;
};

type Edited = {
  /** The field, open and holding `before` */
  open: () => Promise<Locator>;
  before: string;
  stored: () => Promise<string | null | undefined>;
  /** As another device would */
  change: (text: string) => Promise<unknown>;
  path: string;
};

type Setup = (page: Page, alice: AuthResult, bob: AuthResult) => Promise<Edited>;

const taskField =
  (name: "Title" | "Details", key: "title" | "description"): Setup =>
  async (page, { token }) => {
    const before = unique("Before");
    const task = await addTask(token, { title: unique("Task"), [key]: before });
    return {
      before,
      path: "/api/tasks",
      open: async () => {
        await openSheet(page, task.title);
        // Not through the sheet, which is named after the title being edited
        const field = page.getByRole("dialog").getByRole("textbox", { name, exact: true });
        await field.click();
        return field;
      },
      stored: async () =>
        (await tasksOf(token)).find((t) => t.id === task.id)?.[key] as string | null,
      change: (text) => edit(token, "/api/tasks", task.id, { [key]: text }),
    };
  };

const subtaskTitle: Setup = async (page, { token }) => {
  const before = unique("Before");
  const parent = await addTask(token, { title: unique("Task") });
  const subtask = await addTask(token, { title: before, parentId: parent.id, sortOrder: "a0" });
  return {
    before,
    path: "/api/tasks",
    open: async () => {
      const sheet = await openSheet(page, parent.title);
      await sheet.getByRole("button", { name: `Edit ${before}` }).click();
      return sheet.getByRole("textbox", { name: "Subtask", exact: true });
    },
    stored: async () => (await tasksOf(token)).find((t) => t.id === subtask.id)?.title,
    change: (title) => edit(token, "/api/tasks", subtask.id, { title }),
  };
};

const note: Setup = async (page, { token }) => {
  const before = unique("Before");
  const task = await addTask(token, { title: unique("Task") });
  const { id } = await addNote(token, task.id, before);
  return {
    before,
    path: "/api/notes",
    open: async () => {
      const sheet = await openSheet(page, task.title);
      await sheet.getByRole("button", { name: `Edit note: ${before}` }).click();
      return sheet.getByRole("textbox", { name: "Note", exact: true });
    },
    stored: async () => (await notesOf(token)).find((n) => n.id === id)?.content,
    change: (content) => edit(token, "/api/notes", id, { content }),
  };
};

const message: Setup = async (page, { token }, bob) => {
  const before = unique("Before");
  const task = await addTask(token, { title: unique("Task") });
  await shareTask(token, task.id, bob.username);
  const { id } = await say(token, task.id, before);
  return {
    before,
    path: "/api/messages",
    open: async () => {
      const sheet = await openSheet(page, task.title);
      await sheet.getByRole("button", { name: `Edit your message: ${before}` }).click();
      return sheet.getByRole("textbox", { name: "Edit message" });
    },
    stored: async () => (await messagesOf(token)).find((m) => m.id === id)?.content,
    change: (content) => edit(token, "/api/messages", id, { content, editedAt: now() }),
  };
};

const listName: Setup = async (page, { token }) => {
  const before = unique("Before");
  const { id } = await addList(token, before);
  return {
    before,
    path: "/api/categories",
    open: async () => {
      const lists = page.getByTestId("category-sidebar");
      const row = lists.locator(".group\\/pill", { hasText: before });
      await row.hover();
      await row.getByRole("button", { name: "List options" }).click();
      await page.getByRole("button", { name: "Rename", exact: true }).click();
      const field = lists.locator("form input");
      await expect(field).toHaveValue(before);
      return field;
    },
    stored: async () => (await listsOf(token)).find((list) => list.id === id)?.name,
    change: (name) => edit(token, "/api/categories", id, { name }),
  };
};

const FIELDS: [string, Setup][] = [
  ["a task's title", taskField("Title", "title")],
  ["a task's details", taskField("Details", "description")],
  ["a subtask's title", subtaskTitle],
  ["a note", note],
  ["a message", message],
  ["a list's name", listName],
];

test.beforeEach(async ({ user1Auth: { token } }) => {
  const tasks = (await tasksOf(token)).filter((t) => !t.parentId && t.userId);
  await Promise.all([
    ...tasks.map((t) => send("/api/tasks", { method: "DELETE", body: { id: t.id }, token })),
    ...(await listsOf(token)).map((list) =>
      send("/api/categories", { method: "DELETE", body: { id: list.id, tasks: "delete" }, token }),
    ),
  ]);
});

for (const [name, setUp] of FIELDS)
  test.describe(name, () => {
    test("still being typed when the tab closes is saved", async ({
      user1Page: page,
      user1Auth,
      user2Auth,
    }) => {
      const field = await setUp(page, user1Auth, user2Auth);
      await listenLive(page).open();
      await (await field.open()).fill("Typed, not left");
      const next = await page.context().newPage();
      await page.close({ runBeforeUnload: true });
      await next.goto("/");
      await expect.poll(field.stored, { timeout: 15_000 }).toBe("Typed, not left");
    });

    test("is saved once as the page is put away, and still open on coming back", async ({
      user1Page: page,
      user1Auth,
      user2Auth,
    }) => {
      const field = await setUp(page, user1Auth, user2Auth);
      await listenLive(page).open();
      const saves = sentBy(page, "PUT", field.path);
      const box = await field.open();
      await box.fill("Milk eggs");
      await box.evaluate((el: HTMLInputElement) => el.setSelectionRange(4, 4));
      for (let i = 0; i < 3; i++) {
        await switchWindow(box);
        await setPageHidden(page, true);
        await setPageHidden(page, false);
      }
      await expect.poll(field.stored).toBe("Milk eggs");
      await page.waitForTimeout(500);
      expect(saves).toHaveLength(1);

      await expect(box).toBeFocused();
      await page.keyboard.type(", bread,");
      await expect(box).toHaveValue("Milk, bread, eggs");
      await box.blur();
      await expect.poll(field.stored).toBe("Milk, bread, eggs");
      expect(saves).toHaveLength(2);
    });

    test("opened and left without typing never writes over another device's edit", async ({
      user1Page: page,
      user1Auth,
      user2Auth,
    }) => {
      const field = await setUp(page, user1Auth, user2Auth);
      await listenLive(page).open();
      const saves = sentBy(page, "PUT", field.path);
      const box = await field.open();
      await field.change("Newer, from the phone");
      // What's typed next goes on top of what the other device wrote
      await expect(box).toHaveValue("Newer, from the phone");
      await setPageHidden(page, true);
      await setPageHidden(page, false);
      await box.blur();
      await page.waitForTimeout(500);
      expect(saves).toEqual([]);
      expect(await field.stored()).toBe("Newer, from the phone");
    });

    test("typed over while another device changes it keeps what was typed", async ({
      user1Page: page,
      user1Auth,
      user2Auth,
    }) => {
      const field = await setUp(page, user1Auth, user2Auth);
      const live = listenLive(page);
      await live.open();
      const box = await field.open();
      await box.fill("Typed here");
      await field.change("Newer, from the phone");
      await page.waitForTimeout(1000);
      await expect(box).toHaveValue("Typed here");
      await box.blur();
      await expect.poll(field.stored).toBe("Typed here");
    });
  });

for (const [name, setUp] of [FIELDS[2]!, FIELDS[3]!, FIELDS[4]!])
  test(`Escape puts ${name} back as it was, though the page was put away meanwhile`, async ({
    user1Page: page,
    user1Auth,
    user2Auth,
  }) => {
    const field = await setUp(page, user1Auth, user2Auth);
    await listenLive(page).open();
    const box = await field.open();
    await box.fill("Second thoughts");
    await setPageHidden(page, true);
    await setPageHidden(page, false);
    await expect.poll(field.stored).toBe("Second thoughts");
    await box.press("Escape");
    await expect(box).toHaveCount(0);
    await expect(page.locator('[data-slot="drawer-content"]')).toBeVisible();
    await expect(page.getByRole("button", { name: field.before })).toBeVisible();
    await expect.poll(field.stored).toBe(field.before);
  });

test("a title left empty as the page is put away isn't saved", async ({
  user1Page: page,
  user1Auth,
  user2Auth,
}) => {
  const field = await FIELDS[0]![1](page, user1Auth, user2Auth);
  await listenLive(page).open();
  const saves = sentBy(page, "PUT", field.path);
  const box = await field.open();
  await box.fill("");
  await setPageHidden(page, true);
  await setPageHidden(page, false);
  await expect(box).toHaveValue("");
  await box.blur();
  await expect(box).toHaveValue(field.before);
  expect(saves).toEqual([]);
});

const CLOSINGS: [string, (page: Page) => Promise<unknown>][] = [
  ["Escape", (page) => page.keyboard.press("Escape")],
  ["Back", (page) => page.goBack()],
  ["a press outside it", (page) => page.mouse.click(10, 10)],
];

for (const [how, close] of CLOSINGS)
  for (const [name, setUp] of [FIELDS[0]!, FIELDS[1]!, FIELDS[3]!])
    test(`${name} being typed is saved when ${how} closes the sheet`, async ({
      user1Page: page,
      user1Auth,
      user2Auth,
    }) => {
      // There, Escape cancels the edit and leaves the sheet open
      test.skip(how === "Escape" && name === "a note");
      const field = await setUp(page, user1Auth, user2Auth);
      await listenLive(page).open();
      const saves = sentBy(page, "PUT", field.path);
      await (await field.open()).fill("Typed, then closed");
      await close(page);
      await expect(page.locator('[data-slot="drawer-content"]')).toHaveCount(0);
      await expect.poll(field.stored).toBe("Typed, then closed");
      expect(saves).toHaveLength(1);
    });

test("a task deleted elsewhere while its details are typed closes its sheet", async ({
  user1Page: page,
  user1Auth: { token },
}) => {
  const task = await addTask(token, { title: unique("Going") });
  const other = await addTask(token, { title: unique("Staying") });
  await listenLive(page).open();
  const sheet = await openSheet(page, task.title);
  await sheet.getByRole("textbox", { name: "Details" }).fill("Too late");
  await send("/api/tasks", { method: "DELETE", body: { id: task.id }, token });
  await expect(sheet).toHaveCount(0);
  await expect(taskRow(page, other.title)).toBeVisible();
});

test("an unsent message is never sent for you, and is there next time", async ({
  user1Page: page,
  user1Auth: { token },
  user2Auth: bob,
}) => {
  const task = await addTask(token, { title: unique("Task") });
  const other = await addTask(token, { title: unique("Other") });
  for (const { id } of [task, other]) await shareTask(token, id, bob.username);
  await listenLive(page).open();
  const composer = (on: Page) => on.getByRole("textbox", { name: startsWith("Message ") });
  await openSheet(page, task.title);
  await composer(page).fill("Half a thou");
  await setPageHidden(page, true);
  const next = await page.context().newPage();
  await page.close({ runBeforeUnload: true });

  await listenLive(next).open();
  await openSheet(next, other.title);
  await expect(composer(next)).toHaveValue("");
  await next.keyboard.press("Escape");
  await openSheet(next, task.title);
  await expect(composer(next)).toHaveValue("Half a thou");
  expect((await messagesOf(token)).filter((m) => m.taskId === task.id)).toEqual([]);

  await composer(next).fill("Half a thought");
  await composer(next).press("Enter");
  await expect
    .poll(async () => (await messagesOf(token)).filter((m) => m.taskId === task.id))
    .toEqual([expect.objectContaining({ content: "Half a thought" })]);
  await next.reload();
  await expect(next.getByRole("dialog")).toBeVisible();
  await expect(composer(next)).toHaveValue("");
});

test("a new note and a new subtask not yet added are there next time", async ({
  user1Page: page,
  user1Auth: { token },
}) => {
  const task = await addTask(token, { title: unique("Task") });
  await listenLive(page).open();
  const sheet = await openSheet(page, task.title);
  await tapAddLine(sheet, "Add a subtask");
  await sheet.getByRole("textbox", { name: "New subtask" }).fill("Half a subtask");
  await tapAddLine(sheet, "Add a note");
  await sheet.getByRole("textbox", { name: "New note" }).fill("Half a note");
  const next = await page.context().newPage();
  await page.close({ runBeforeUnload: true });

  await listenLive(next).open();
  const again = await openSheet(next, task.title);
  await expect(again.getByRole("textbox", { name: "New note" })).toHaveValue("Half a note");
  const subtask = again.getByRole("textbox", { name: "New subtask" });
  await expect(subtask).toHaveValue("Half a subtask");
  await subtask.press("Enter");
  await expect(again.getByRole("checkbox", { name: "Half a subtask" })).toBeVisible();
  await expect(subtask).toHaveValue("");
  expect(await notesOf(token).then((all) => all.filter((n) => n.taskId === task.id))).toEqual([]);
});

test.describe("with an update waiting", () => {
  const newerBuildTakesOver = async (page: Page) => {
    await page.evaluate(() =>
      navigator.serviceWorker.dispatchEvent(
        new MessageEvent("message", { data: { type: "BUILD_VERSION", version: "a-newer-build" } }),
      ),
    );
    await expect(page.getByText("A new version of Ajot is ready")).toBeVisible();
  };

  test("text being typed is saved, and the page waits to reload until it's left", async ({
    user1Page: page,
    user1Auth,
    user2Auth,
  }) => {
    const field = await FIELDS[1]![1](page, user1Auth, user2Auth);
    await listenLive(page).open();
    const box = await field.open();
    await newerBuildTakesOver(page);
    let loads = 0;
    page.on("load", () => loads++);
    await box.fill("Typed before the update");
    await setPageHidden(page, true);
    await expect.poll(field.stored).toBe("Typed before the update");
    await page.waitForTimeout(500);
    expect(loads).toBe(0);
    await setPageHidden(page, false);
    await expect(box).toBeFocused();

    await box.blur();
    const reloaded = page.waitForEvent("load");
    await setPageHidden(page, true);
    await reloaded;
  });

  test("an unsent message or task holds the reload, though its field isn't in use", async ({
    user1Page: page,
    user1Auth: { token },
    user2Auth: bob,
  }) => {
    const task = await addTask(token, { title: unique("Task") });
    await shareTask(token, task.id, bob.username);
    await listenLive(page).open();
    await newerBuildTakesOver(page);
    let loads = 0;
    page.on("load", () => loads++);
    const putAway = async () => {
      await setPageHidden(page, true);
      await page.waitForTimeout(500);
      await setPageHidden(page, false);
    };

    const capture = page.locator("#add-task-input");
    await capture.fill("Not added yet");
    await capture.blur();
    await putAway();
    expect(loads).toBe(0);
    await capture.fill("");

    await openSheet(page, task.title);
    const composer = page.getByRole("textbox", { name: startsWith("Message ") });
    await composer.fill("Not sent yet");
    await composer.blur();
    await putAway();
    expect(loads).toBe(0);

    await composer.press("Enter");
    await composer.blur();
    const reloaded = page.waitForEvent("load");
    await setPageHidden(page, true);
    await reloaded;
  });
});

test.describe("a task added before the lists have loaded", () => {
  // As on a new sign-in: nothing saved here, and a server slow to answer
  const openBeforeLists = async (page: Page) => {
    await page.evaluate(
      () =>
        new Promise<void>((done) => {
          const request = indexedDB.open("newtab-todo-snapshot");
          request.onsuccess = () => {
            const store = request.result.transaction("queries", "readwrite").objectStore("queries");
            store.clear().onsuccess = () => {
              request.result.close();
              done();
            };
          };
        }),
    );
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    await page.route("**/api/tasks", async (route) => {
      if (route.request().method() === "GET") await held;
      await route.fallback().catch(() => {});
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#add-task-input");
    return { listsAnswer: answer };
  };

  test("shows at once, then after the tasks already there", async ({
    user1Page: page,
    user1Auth: { token },
  }) => {
    const [first, second] = [unique("First"), unique("Second")];
    await addTask(token, { title: first });
    await addTask(token, { title: second });
    const { listsAnswer } = await openBeforeLists(page);
    const early = [unique("Early"), unique("Earlier")];
    for (const title of early) {
      await page.fill("#add-task-input", title);
      await page.keyboard.press("Enter");
      await expect(taskRow(page, title)).toBeVisible();
    }
    await expect(page.locator("#add-task-input")).toHaveValue("");
    listsAnswer();
    const rows = page.locator("[data-task-id]");
    await expect(rows).toHaveText([first, second, ...early].map(startsWith));
    await page.reload();
    await expect(rows).toHaveText([first, second, ...early].map(startsWith));
  });

  test("is kept when the tab closes straight away, with who it's shared with", async ({
    user1Page: page,
    user2Auth: bob,
  }) => {
    await openBeforeLists(page);
    const title = unique("Early");
    const input = page.locator("#add-task-input");
    await input.fill(`${title} @`);
    await input.pressSequentially("Bo");
    await page.getByRole("option", { name: new RegExp(bob.name) }).click();
    await page.route("**/api/tasks", (route) =>
      route.request().method() === "POST" ? route.abort() : route.fallback(),
    );
    await input.press("Enter");
    const next = await page.context().newPage();
    await page.close({ runBeforeUnload: true });
    await next.goto("/");
    await expect
      .poll(async () => (await tasksOf(bob.token)).map((t: ApiTask) => t.title), {
        timeout: 15_000,
      })
      .toContain(title);
  });
});
