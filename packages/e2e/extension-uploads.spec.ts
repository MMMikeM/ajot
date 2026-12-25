import { chromium, type BrowserContext, type Worker } from "@playwright/test";
import { resolve } from "node:path";
import { test, expect, watchContext } from "./fixtures";
import { addTask, apiRequest } from "./helpers/api";
import { deliverPush, queueUpload } from "./helpers/background";
import { API_PORT } from "./helpers/stack";

// Runs against the built Chrome extension: `pnpm test:e2e:background`

const EXTENSION_DIR = resolve(import.meta.dirname, "../client/dist-extension/chrome");

let context: BrowserContext;
let background: Worker;
let expectClean: () => void;

test.beforeEach(async () => {
  context = await chromium.launchPersistentContext("", {
    // The headless shell can't load extensions
    channel: "chromium",
    args: [`--disable-extensions-except=${EXTENSION_DIR}`, `--load-extension=${EXTENSION_DIR}`],
  });
  expectClean = await watchContext(context);
  background = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
});

test.afterEach(async () => {
  expectClean();
  await context.close();
});

declare const chrome: {
  storage: { local: { set: (items: Record<string, string>) => Promise<void> } };
};

const HOUR = 60 * 60_000;

test("a file the server keeps failing to take waits out its hour, whatever wakes the background", async ({
  user1Auth,
}) => {
  const { token, userId } = user1Auth;
  const task = await addTask(token);
  await background.evaluate((items) => chrome.storage.local.set(items), {
    "newtab-todo-token": token,
    "newtab-todo-server-url": `http://localhost:${API_PORT}`,
    "newtab-todo-user-id": userId,
  });
  const queue = (id: string, retryAt: number) =>
    queueUpload(background, { id, taskId: task.id, uploaderId: userId, text: id, retryAt });
  // The queue goes in order of id, so the waiting one would have gone by the time the other has
  const [waiting, due] = [`a-waiting${Date.now()}`, `b-due${Date.now()}`];
  await queue(waiting, Date.now() + HOUR);
  await queue(due, 0);

  await deliverPush(context, `chrome-extension://${new URL(background.url()).host}`, {
    type: "sync",
  });
  const onServer = async () =>
    (
      await apiRequest<{ id: string; uploadedAt: string | null }[]>(
        "GET",
        "/api/attachments",
        undefined,
        token,
      )
    ).filter((row) => row.id === waiting || (row.id === due && row.uploadedAt));
  await expect.poll(async () => (await onServer()).map((row) => row.id)).toContain(due);
  expect((await onServer()).map((row) => row.id)).toEqual([due]);
});
