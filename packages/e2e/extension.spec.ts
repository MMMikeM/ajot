import { chromium, type BrowserContext, type Worker } from "@playwright/test";
import { resolve } from "node:path";
import { test, expect, watchContext } from "./fixtures";
import { addList, apiRequest, ensureMutualContacts, tasksOf, uploadImage } from "./helpers/api";
import { getOrCreateUser, type AuthResult } from "./helpers/auth";
import { deliverPush, queueUpload, savedTitles } from "./helpers/background";
import { expectEditsToSurviveFlight } from "./helpers/flight-mode";
import { API_PORT } from "./helpers/stack";
import { USER_1 } from "./helpers/users";

// Runs against the built Chrome extension: `pnpm test:e2e:background`. Playwright can't load a
// Firefox MV2 add-on, so its background is checked by hand.

const EXTENSION_DIR = resolve(import.meta.dirname, "../client/dist-extension/chrome");
const SERVER_URL = `http://localhost:${API_PORT}`;

let context: BrowserContext;
let background: Worker;
let extensionUrl: string;
let expectClean: () => void;

test.beforeEach(async () => {
  context = await chromium.launchPersistentContext("", {
    // The headless shell can't load extensions
    channel: "chromium",
    args: [`--disable-extensions-except=${EXTENSION_DIR}`, `--load-extension=${EXTENSION_DIR}`],
  });
  expectClean = await watchContext(context);
  background = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  // URL.origin is "null" for a scheme Node doesn't know
  extensionUrl = `chrome-extension://${new URL(background.url()).host}`;
});

test.afterEach(async () => {
  expectClean();
  await context.close();
});

const addTask = (token: string, title: string) => {
  const now = new Date().toISOString();
  const task = { id: crypto.randomUUID(), userId: "", title, createdAt: now, updatedAt: now };
  return apiRequest<{ id: string }>("POST", "/api/tasks", task, token);
};

// The part of the extension API used below, which only exists inside the extension
declare const chrome: {
  storage: { local: { set: (items: Record<string, string>) => Promise<void> } };
};

const signInBackground = (auth: AuthResult) =>
  background.evaluate(
    (session) =>
      chrome.storage.local.set({
        "newtab-todo-token": session.token,
        "newtab-todo-server-url": session.serverUrl,
        "newtab-todo-user-id": session.userId,
      }),
    { token: auth.token, serverUrl: SERVER_URL, userId: auth.userId },
  );

// What signIn() sets, before the first load: signed out, the tab would save empty lists
const signInTabs = (auth: AuthResult) =>
  context.addInitScript(
    ({ userId, token, name, username, serverUrl }) => {
      localStorage.setItem("newtab-todo-token", token);
      localStorage.setItem("newtab-todo-server-url", serverUrl);
      localStorage.setItem("newtab-todo-user-id", userId);
      localStorage.setItem("newtab-todo-user-info", JSON.stringify({ id: userId, name, username }));
      localStorage.setItem("newtab-todo-swipe-hint-seen", "1");
    },
    { ...auth, serverUrl: SERVER_URL },
  );

const openTab = async (path = "index.html") => {
  const page = await context.newPage();
  await page.goto(`${extensionUrl}/${path}`);
  return page;
};

/** A new tab in flight mode, so it can only show what was saved. */
const openInFlightMode = async (auth: AuthResult, path?: string) => {
  await context.setOffline(true);
  await signInTabs(auth);
  return openTab(path);
};

test("edits made offline are there in the next new tab, and are sent once", async ({
  user1Auth,
}) => {
  await signInTabs(user1Auth);
  await expectEditsToSurviveFlight(context, user1Auth.token, openTab);
});

test.describe("the extension's background saves the lists for the next new tab", () => {
  test("on sign-in, with no tab open", async ({ user1Auth }) => {
    const title = `Added elsewhere ${Date.now()}`;
    await addTask(user1Auth.token, title);

    await signInBackground(user1Auth);
    await expect.poll(() => savedTitles(background)).toContain(title);

    const page = await openInFlightMode(user1Auth);
    await expect(page.getByText(title)).toBeVisible();
  });

  test("on a sync push, with no tab open", async ({ user1Auth }) => {
    await signInBackground(user1Auth);
    await expect.poll(() => savedTitles(background)).not.toBeNull();

    const title = `Added elsewhere later ${Date.now()}`;
    await addTask(user1Auth.token, title);
    await deliverPush(context, extensionUrl, { type: "sync" });
    await expect.poll(() => savedTitles(background)).toContain(title);

    const page = await openInFlightMode(user1Auth);
    await expect(page.getByText(title)).toBeVisible();
  });
});

// The first tab leads, so it sends what the second queues: it must learn the server signed in to,
// not only the token, or every edit waits for a reload
test("a tab open before signing in sends what's added after, to the server signed in to", async ({
  user1Auth,
}) => {
  const leader = await context.newPage();
  await leader.goto(`${extensionUrl}/index.html`);
  await leader.waitForSelector("#add-task-input");

  const page = await context.newPage();
  await page.goto(`${extensionUrl}/index.html#/auth`);
  await page.getByLabel("Server").fill(SERVER_URL);
  await page.getByLabel("Username").fill(user1Auth.username);
  await page.getByLabel("Password").fill(USER_1.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForSelector("#add-task-input");

  const title = `Added after signing in ${Date.now()}`;
  await page.fill("#add-task-input", title);
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => (await tasksOf(user1Auth.token)).map((t) => t.title), { timeout: 10_000 })
    .toContain(title);
});

// What a tab queued before it closed: the background sends it, so collaborators get it with no tab
// open
test("the extension's background sends a file a tab queued, on a push", async ({ user1Auth }) => {
  const taskId = crypto.randomUUID();
  const now = new Date().toISOString();
  await apiRequest(
    "POST",
    "/api/tasks",
    { id: taskId, userId: "", title: "With a file", createdAt: now, updatedAt: now },
    user1Auth.token,
  );
  await background.evaluate(
    (session) =>
      chrome.storage.local.set({
        "newtab-todo-token": session.token,
        "newtab-todo-server-url": session.serverUrl,
        "newtab-todo-user-id": session.userId,
      }),
    { token: user1Auth.token, serverUrl: SERVER_URL, userId: user1Auth.userId },
  );
  const id = `bg${Date.now()}`;
  await queueUpload(background, { id, taskId, uploaderId: user1Auth.userId, text: "from no tab" });

  await deliverPush(context, extensionUrl, { type: "sync" });
  await expect
    .poll(async () => {
      const rows = await apiRequest<{ id: string; uploadedAt: string | null }[]>(
        "GET",
        "/api/attachments",
        undefined,
        user1Auth.token,
      );
      return rows.find((row) => row.id === id)?.uploadedAt ?? null;
    })
    .not.toBeNull();
});

const savedThumbnail = (id: string) =>
  background.evaluate(
    (key) =>
      new Promise<boolean>((done) => {
        const open = indexedDB.open("ajot-files");
        open.onupgradeneeded = () => open.transaction?.abort();
        open.onerror = () => done(false);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains("blobs")) return done(false);
          const read = db.transaction("blobs").objectStore("blobs").get(key);
          read.onsuccess = () => {
            db.close();
            done(read.result !== undefined);
          };
        };
      }),
    `${id}:thumb`,
  );

test("the extension's background saves an attachment's thumbnail, which a tab offline shows", async ({
  user1Auth,
}) => {
  const title = `With a photo ${Date.now()}`;
  const task = await addTask(user1Auth.token, title);
  const id = await uploadImage(user1Auth.token, task.id);
  await background.evaluate(
    (session) =>
      chrome.storage.local.set({
        "newtab-todo-token": session.token,
        "newtab-todo-server-url": session.serverUrl,
        "newtab-todo-user-id": session.userId,
      }),
    { token: user1Auth.token, serverUrl: SERVER_URL, userId: user1Auth.userId },
  );

  await deliverPush(context, extensionUrl, { type: "sync" });
  await expect.poll(() => savedThumbnail(id)).toBe(true);

  const page = await openInFlightMode(user1Auth);
  await page.getByText(title).click();
  const tile = page.getByRole("button", { name: "pixel.png" });
  await expect(tile.locator("img")).toHaveJSProperty("complete", true);
  expect(await tile.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
});

type KeptShare = {
  title?: string;
  text?: string;
  url?: string;
  to?: Record<string, unknown>;
  note?: { id: string; content: string };
  userId?: string;
};

/** What the context menu keeps: before it opens the share page, or before it sends a one-click add. */
const keepShare = (id: string, text: KeptShare) =>
  background.evaluate(
    ({ id, text }) =>
      new Promise<void>((done, fail) => {
        const open = indexedDB.open("ajot-shares", 1);
        open.onupgradeneeded = () => open.result.createObjectStore("shares");
        open.onsuccess = () => {
          const tx = open.result.transaction("shares", "readwrite");
          tx.objectStore("shares").put(text, id);
          tx.oncomplete = () => (open.result.close(), done());
          tx.onerror = () => fail(tx.error);
        };
        open.onerror = () => fail(open.error);
      }),
    { id, text },
  );

type Row = {
  title: string;
  description: string | null;
  categoryId: string | null;
  shares: { sharedWithUserId: string }[];
};

const serverTask = async (token: string, title: string) =>
  (await apiRequest<Row[]>("GET", "/api/tasks", undefined, token)).find((t) => t.title === title);

test.describe("what the context menu opens in Ajot", () => {
  // As in use: the background has saved the lists a tab opens on offline
  test.beforeEach(async ({ user1Auth }) => {
    await signInBackground(user1Auth);
    await expect.poll(() => savedTitles(background)).not.toBeNull();
  });

  test("becomes a task with its sheet open, offline, and syncs once online", async ({
    user1Auth,
  }) => {
    const title = `Opened from a page ${Date.now()}`;
    const id = crypto.randomUUID();
    await keepShare(id, { title, url: "https://a.test/product?variant=1" });

    const page = await openInFlightMode(user1Auth, `index.html#/share?id=${id}`);
    const sheet = page.getByRole("dialog", { name: title, exact: true });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("link", { name: "a.test/product?variant=1" })).toBeVisible();

    await context.setOffline(false);
    await expect
      .poll(async () => (await serverTask(user1Auth.token, title))?.description)
      .toBe("https://a.test/product?variant=1");
  });

  test("left behind by a tab closed before it opened, is added by the next", async ({
    user1Auth,
  }) => {
    const title = `Kept, never opened ${Date.now()}`;
    await keepShare(crypto.randomUUID(), { title, url: "https://a.test/" });

    const page = await openInFlightMode(user1Auth);
    await expect(page.getByText(title)).toBeVisible();
  });
});

const keptShareIds = () =>
  background.evaluate(
    () =>
      new Promise<string[]>((done, fail) => {
        const open = indexedDB.open("ajot-shares", 1);
        open.onupgradeneeded = () => open.result.createObjectStore("shares");
        open.onsuccess = () => {
          const keys = open.result.transaction("shares").objectStore("shares").getAllKeys();
          keys.onsuccess = () => (open.result.close(), done(keys.result as string[]));
          keys.onerror = () => fail(keys.error);
        };
      }),
  );

test.describe("a one-click add from the menu that couldn't reach the server", () => {
  test.beforeEach(async ({ user1Auth }) => {
    await signInBackground(user1Auth);
    await expect.poll(() => savedTitles(background)).not.toBeNull();
  });

  test("shows in the Inbox of a tab opened offline, and syncs from it", async ({ user1Auth }) => {
    const title = `Added from the menu offline ${Date.now()}`;
    await keepShare(crypto.randomUUID(), {
      title,
      text: "https://a.test/walker",
      to: { kind: "inbox" },
      userId: user1Auth.userId,
    });

    const page = await openInFlightMode(user1Auth);
    await expect(page.getByText(title)).toBeVisible();

    await context.setOffline(false);
    await expect
      .poll(async () => (await serverTask(user1Auth.token, title))?.description)
      .toBe("https://a.test/walker");
  });

  test("to a list, is added to that list by a tab opened offline", async ({ user1Auth }) => {
    const list = await addList(user1Auth.token, `Wishlist ${Date.now()}`);
    const title = `Filed from the menu offline ${Date.now()}`;
    await keepShare(crypto.randomUUID(), {
      title,
      to: { kind: "list", categoryId: list.id },
      userId: user1Auth.userId,
    });

    await openInFlightMode(user1Auth);
    await context.setOffline(false);
    await expect
      .poll(async () => (await serverTask(user1Auth.token, title))?.categoryId)
      .toBe(list.id);
  });

  test("is shared, with its note, by the background with no tab open", async ({
    user1Auth,
    user2Auth,
  }) => {
    const title = `Shared from the menu later ${Date.now()}`;
    const note = { id: crypto.randomUUID(), content: `Size 2 ${Date.now()}` };
    // What an older build kept, which nothing sends any more: dropped, not left blocking the rest
    const sentTitle = `Sent by an older build ${Date.now()}`;
    await keepShare("0-kept-by-an-older-build", {
      title: sentTitle,
      to: { kind: "send", recipientId: user2Auth.userId },
      userId: user1Auth.userId,
    });
    await keepShare(crypto.randomUUID(), {
      title,
      text: "https://a.test/bike",
      to: { kind: "inbox", shareWith: [{ id: crypto.randomUUID(), userId: user2Auth.userId }] },
      note,
      userId: user1Auth.userId,
    });
    const othersId = crypto.randomUUID();
    const othersTitle = `Another account's ${Date.now()}`;
    await keepShare(othersId, {
      title: othersTitle,
      to: { kind: "inbox" },
      userId: "someone-else",
    });

    await deliverPush(context, extensionUrl, { type: "sync" });
    await expect.poll(() => serverTask(user2Auth.token, title)).toBeDefined();
    // The note goes after the share, so Bob can see the task before it lands
    const savedNote = async () =>
      (
        await apiRequest<{ id: string; content: string }[]>(
          "GET",
          "/api/notes",
          undefined,
          user1Auth.token,
        )
      ).find((n) => n.id === note.id)?.content;
    await expect.poll(savedNote).toBe(note.content);

    expect(await serverTask(user1Auth.token, othersTitle)).toBeUndefined();
    expect(await serverTask(user2Auth.token, sentTitle)).toBeUndefined();
    expect(await keptShareIds()).toEqual([othersId]);
  });
});

test.describe("the toolbar popup", () => {
  const PAGE = {
    title: "PINOLINO Fiete Children's Walker with Brake System : Amazon.de: Baby Products",
    url: "https://www.amazon.de/-/en/PINOLINO-Childrens-Walker/dp/B0821HZLRV/",
  };

  /** The popup as the toolbar opens it, over a page in the tab. */
  const openPopup = async () => {
    const page = await context.newPage();
    await page.setViewportSize({ width: 360, height: 304 });
    // Opened as a tab, its active tab would be itself, and there's no page to read
    const picture = `${extensionUrl}/icons/icon-192.png`;
    await page.addInitScript(
      ({ tab, picture }) => {
        const { chrome } = globalThis as unknown as {
          chrome: { tabs: { query: unknown }; scripting: { executeScript: unknown } };
        };
        chrome.tabs.query = async () => [{ id: 1, ...tab }];
        chrome.scripting.executeScript = async () => [
          { result: { siteName: "Amazon.de", image: picture } },
        ];
      },
      { tab: PAGE, picture },
    );
    await page.goto(`${extensionUrl}/popup.html`);
    return page;
  };

  test("adds the page to the list picked", async ({ user1Auth }) => {
    const list = await addList(user1Auth.token, "Gifts");
    await signInBackground(user1Auth);
    await expect.poll(() => savedTitles(background)).not.toBeNull();

    const popup = await openPopup();
    const title = popup.getByRole("textbox", { name: "Title" });
    await expect(popup.getByRole("textbox", { name: "Details" })).toHaveValue(PAGE.url);

    await popup.getByRole("combobox", { name: "Where it goes" }).click();
    const option = popup.getByRole("option", { name: "Gifts", exact: true });
    await expect(option).toBeVisible();
    await option.click();
    await title.fill("Walker for Leo");
    await popup.getByRole("button", { name: "Add", exact: true }).click();

    await expect
      .poll(async () => {
        const task = await serverTask(user1Auth.token, "Walker for Leo");
        return task && { categoryId: task.categoryId, description: task.description };
      })
      .toEqual({ categoryId: list.id, description: PAGE.url });
  });
  test("files the page in a list, shared with the people picked", async ({
    user1Auth,
    user2Auth,
  }, testInfo) => {
    const listName = `Reading ${Date.now()}`;
    const list = await addList(user1Auth.token, listName);
    const carol = await getOrCreateUser(
      {
        name: "Carol E2E",
        username: `e2e_carol_${testInfo.workerIndex}`,
        password: "e2e-password-carol-99",
      },
      user1Auth,
    );
    await ensureMutualContacts(user1Auth.token, carol.token);
    await signInBackground(user1Auth);
    await expect.poll(() => savedTitles(background)).not.toBeNull();

    const popup = await openPopup();
    await popup.getByRole("textbox", { name: "Title" }).fill("Walker reviews");
    await popup.getByRole("combobox", { name: "Where it goes" }).click();
    await popup.getByRole("option", { name: listName, exact: true }).click();

    const shareWith = popup.getByRole("combobox", { name: "Share with" });
    await shareWith.click();
    await popup.getByRole("option", { name: new RegExp(user2Auth.name) }).click();
    await shareWith.fill("car");
    await shareWith.press("Enter");
    await expect(popup.getByRole("button", { name: "Don't share with Carol E2E" })).toBeVisible();
    // Straight from the field, with its suggestions open again
    await shareWith.click();
    await expect(popup.getByRole("listbox")).toBeVisible();
    await popup.getByRole("button", { name: "Add and share", exact: true }).click();

    await expect
      .poll(async () => {
        const task = await serverTask(user1Auth.token, "Walker reviews");
        return (
          task && {
            categoryId: task.categoryId,
            sharedWith: new Set(task.shares.map((share) => share.sharedWithUserId)),
          }
        );
      })
      .toEqual({ categoryId: list.id, sharedWith: new Set([user2Auth.userId, carol.userId]) });
  });
});
