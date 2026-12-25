import type { Locator, Page, Response, Route } from "@playwright/test";
import { test, expect } from "./fixtures";
import { addTask, apiRequest, newId } from "./helpers/api";
import { createTask, taskRow } from "./helpers/app";
import type { AuthResult } from "./helpers/auth";

// A file and its task go to the server separately, the file from the upload queue and the task from
// the outbox, so either can get there first

const NOTE_TEXT = "Gate B12, seat 14C";
const NOTE = { name: "boarding.txt", mimeType: "text/plain", buffer: Buffer.from(NOTE_TEXT) };

type ApiAttachment = { id: string; taskId: string; uploadedAt: string | null };

const uploadedTo = async (token: string, taskId: string) =>
  (await apiRequest<ApiAttachment[]>("GET", "/api/attachments", undefined, token)).filter(
    (a) => a.taskId === taskId && a.uploadedAt,
  );

const isAnswer = (response: Response, method: string, path: string, status: number) =>
  response.request().method() === method &&
  new URL(response.url()).pathname === path &&
  response.status() === status;

const answered = (page: Page, method: string, path: string, status = 200, timeout?: number) =>
  page.waitForResponse((r) => isAnswer(r, method, path, status), { timeout });

const uploadCompleted = (page: Page, timeout?: number) =>
  answered(page, "POST", "/api/attachments/complete", 200, timeout);

/** Keeps every `method path` request from the server until it's released. */
const hold = async (page: Page, method: string, path: string) => {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => url.pathname === path,
    async (route: Route) => {
      if (route.request().method() === method) await released;
      await route.fallback();
    },
  );
  return release;
};

const openNewTask = async (page: Page, auth: AuthResult, label: string) => {
  const title = `${label} ${newId().slice(0, 8)}`;
  const task = await addTask(auth.token, { title });
  await page.goto(`/task/${task.id}`, { waitUntil: "domcontentloaded" });
  const sheet = page.getByRole("dialog", { name: title, exact: true });
  await expect(sheet.getByRole("button", { name: "Attach a file" })).toBeVisible({
    timeout: 15_000,
  });
  return { task, title, sheet };
};

const attach = (sheet: Locator) => sheet.locator('input[type="file"]').setInputFiles(NOTE);

const fileRow = (sheet: Locator) =>
  sheet.locator(".group\\/row", { has: sheet.page().getByText(NOTE.name, { exact: true }) });

const undo = (page: Page) =>
  page.locator("[data-toast-undo]").getByRole("button", { name: "Undo" }).click();

test("a file on a task that's slow to save uploads as soon as the task has", async ({
  user1Page: page,
  user1Auth,
}) => {
  const release = await hold(page, "POST", "/api/tasks");
  const title = `Slow to save ${newId().slice(0, 8)}`;
  await createTask(page, title);
  await taskRow(page, title).getByText(title).click();
  const sheet = page.getByRole("dialog", { name: title, exact: true });
  await expect(sheet.getByRole("button", { name: "Attach a file" })).toBeVisible();
  const refused = answered(page, "POST", "/api/attachments", 404);
  await attach(sheet);
  await refused;
  // Long enough that the next time it would ask by itself is several seconds off
  await page.waitForTimeout(9_000);

  const completed = uploadCompleted(page, 4_000);
  release();
  const { taskId } = await (await completed).json();
  await expect(fileRow(sheet)).toContainText(`${NOTE_TEXT.length} B · TXT`);
  expect(await uploadedTo(user1Auth.token, taskId)).toHaveLength(1);
});

test("Undo of a task's delete brings back the file that was still uploading to it", async ({
  user1Page: page,
  user1Auth,
}) => {
  const { task, title, sheet } = await openNewTask(page, user1Auth, "Deleted by mistake");
  const release = await hold(page, "POST", "/api/attachments");
  await attach(sheet);
  await expect(fileRow(sheet)).toContainText("Uploading");

  const deleted = answered(page, "DELETE", "/api/tasks");
  await sheet.getByRole("button", { name: "Delete task" }).click();
  await deleted;
  const refused = answered(page, "POST", "/api/attachments", 410);
  release();
  await refused;

  // The file shows with its task before the server has heard of the Undo
  await page.context().setOffline(true);
  await undo(page);
  await taskRow(page, title).getByText(title).click();
  await expect(fileRow(sheet)).toContainText("Saved here · uploads when online");

  const completed = uploadCompleted(page, 10_000);
  await page.context().setOffline(false);
  await completed;
  await expect(fileRow(sheet)).toContainText(`${NOTE_TEXT.length} B · TXT`);
  expect(await uploadedTo(user1Auth.token, task.id)).toHaveLength(1);
});

test("a file added, and its task deleted and brought back, all in flight mode, uploads on landing", async ({
  user1Page: page,
  user1Auth,
}) => {
  const { task, title, sheet } = await openNewTask(page, user1Auth, "In flight");
  await page.context().setOffline(true);
  await attach(sheet);
  await expect(fileRow(sheet)).toContainText("Saved here · uploads when online");
  await sheet.getByRole("button", { name: "Delete task" }).click();
  await undo(page);
  await expect(taskRow(page, title)).toBeVisible();

  // The upload asks after the delete has landed and before the Undo behind it has
  const releaseUpload = await hold(page, "POST", "/api/attachments");
  const releaseUndo = await hold(page, "PUT", "/api/tasks");
  const deleted = answered(page, "DELETE", "/api/tasks");
  const refused = answered(page, "POST", "/api/attachments", 410);
  await page.context().setOffline(false);
  await deleted;
  releaseUpload();
  await refused;

  const completed = uploadCompleted(page, 10_000);
  releaseUndo();
  await completed;
  expect(await uploadedTo(user1Auth.token, task.id)).toHaveLength(1);
});

test("a file deleted from another device leaves this one, and still uploads if it's brought back", async ({
  user1Page: page,
  user1Auth,
}) => {
  const { task, sheet } = await openNewTask(page, user1Auth, "Deleted elsewhere");
  const release = await hold(page, "POST", "/api/attachments/upload-url");
  const added = answered(page, "POST", "/api/attachments");
  await attach(sheet);
  const { id } = await (await added).json();

  await apiRequest("DELETE", "/api/attachments", { id }, user1Auth.token);
  const refused = answered(page, "POST", "/api/attachments/upload-url", 410);
  release();
  await refused;
  await expect(fileRow(sheet)).toHaveCount(0);

  const completed = uploadCompleted(page, 15_000);
  await apiRequest("PUT", "/api/attachments", { id }, user1Auth.token);
  await completed;
  await expect(fileRow(sheet)).toContainText(`${NOTE_TEXT.length} B · TXT`);
  expect(await uploadedTo(user1Auth.token, task.id)).toHaveLength(1);
});
