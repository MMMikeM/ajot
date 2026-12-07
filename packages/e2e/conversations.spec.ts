import { test, expect, type Page } from "./fixtures";
import { addTask, apiRequest, newId, now, send, shareTask } from "./helpers/api";
import { startsWith } from "./helpers/app";
import { listenLive } from "./helpers/live";

const unique = (name: string) => `${name} ${newId().slice(0, 8)}`;
const firstName = (name: string) => name.split(" ")[0]!;

const openDetail = async (page: Page, title: string) => {
  await page
    .locator("[data-task-id]", { hasText: title })
    .first()
    .getByRole("button", { name: startsWith(title) })
    .click();
  const sheet = page.getByRole("dialog", { name: title, exact: true });
  await expect(sheet).toBeVisible();
  return sheet;
};

const conversation = (page: Page) => page.getByRole("region", { name: "Conversation" });

const write = async (page: Page, to: string, text: string) => {
  const field = page.getByRole("textbox", { name: `Message ${to}`, exact: true });
  await field.fill(text);
  await field.press("Enter");
};

type ApiMessage = { id: string; taskId: string; content: string; user: { name: string } };
const messagesOf = (token: string) =>
  apiRequest<ApiMessage[]>("GET", "/api/messages", undefined, token);

test.describe("a conversation on a shared task", () => {
  test("reaches the other person live, under its writer's name", async ({
    user1Auth: alice,
    user2Auth: bob,
    user1Page: alicePage,
    user2Page: bobPage,
  }) => {
    const task = await addTask(alice.token, { title: unique("Passport") });
    await shareTask(alice.token, task.id, bob.username);
    const aliceLive = listenLive(alicePage);
    await aliceLive.open();

    await openDetail(bobPage, task.title);
    await expect(conversation(bobPage).getByText(`With ${firstName(alice.name)}`)).toBeVisible();
    await write(bobPage, firstName(alice.name), "Got the forms, need your passport number");

    await openDetail(alicePage, task.title);
    const thread = conversation(alicePage);
    await expect(thread.getByText("Got the forms, need your passport number")).toBeVisible();
    await expect(thread.getByTitle(bob.name)).toBeVisible();
    // Only its writer can change it
    await expect(thread.getByRole("button", { name: "Delete message" })).toHaveCount(0);
    aliceLive.assertAllApplied();
  });

  test("written offline, it shows as sending and goes once the device is back", async ({
    user1Auth: alice,
    user2Auth: bob,
    user2Page: page,
  }) => {
    const task = await addTask(alice.token, { title: unique("Offline") });
    await shareTask(alice.token, task.id, bob.username);
    await page.reload();
    await openDetail(page, task.title);

    await page.context().setOffline(true);
    await write(page, firstName(alice.name), "It's in the drawer");
    await expect(conversation(page).getByText("Sending", { exact: true })).toBeVisible();

    await page.context().setOffline(false);
    await expect(conversation(page).getByText("Sending", { exact: true })).toHaveCount(0);
    await expect
      .poll(async () => (await messagesOf(alice.token)).map((m) => m.content))
      .toContain("It's in the drawer");
  });

  test("arrives with the task when it's shared later", async ({
    user1Auth: alice,
    user2Auth: bob,
    user2Page: page,
  }) => {
    const task = await addTask(alice.token, { title: unique("Later") });
    const live = listenLive(page);
    await live.open();
    const message = {
      id: newId(),
      taskId: task.id,
      content: "Before you saw it",
      createdAt: now(),
    };
    await apiRequest("POST", "/api/messages", { ...message, updatedAt: now() }, alice.token);

    await shareTask(alice.token, task.id, bob.username);

    await live.expectHeard("messages.insert", message.id);
    await openDetail(page, task.title);
    await expect(conversation(page).getByText("Before you saw it")).toBeVisible();
    live.assertAllApplied();
  });

  test("its notification opens the task at the newest message", async ({
    user1Auth: alice,
    user2Auth: bob,
    user2Page: page,
  }) => {
    const task = await addTask(alice.token, { title: unique("Long talk") });
    await shareTask(alice.token, task.id, bob.username);
    const start = Date.now() - 60 * 60_000;
    for (let i = 1; i <= 30; i++) {
      const at = new Date(start + i * 60_000).toISOString();
      const message = { id: newId(), taskId: task.id, content: `Message ${i}`, createdAt: at };
      await apiRequest("POST", "/api/messages", { ...message, updatedAt: at }, alice.token);
    }

    await page.goto(`/task/${task.id}?at=conversation`);
    const thread = conversation(page);
    await expect(thread.getByText("Message 30", { exact: true })).toBeInViewport();
    await expect(thread.getByText("Message 1", { exact: true })).not.toBeInViewport();
  });

  test("sent again after a lost response, is the same message; someone else's id is refused", async ({
    user1Auth: alice,
    user2Auth: bob,
  }) => {
    const task = await addTask(alice.token, { title: unique("Retry") });
    await shareTask(alice.token, task.id, bob.username);
    const at = now();
    const body = { id: newId(), taskId: task.id, content: "Once", createdAt: at, updatedAt: at };
    const post = (token: string) => send("/api/messages", { method: "POST", body, token });

    const [first, again] = [await post(alice.token), await post(alice.token)];
    expect(first.status).toBe(200);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(await first.json());
    expect((await post(bob.token)).status).toBe(409);
    expect((await messagesOf(alice.token)).filter((m) => m.id === body.id)).toHaveLength(1);
  });

  test("isn't offered on a task no one else can see", async ({ user1Auth: alice, user1Page }) => {
    const task = await addTask(alice.token, { title: unique("Mine alone") });
    await user1Page.reload();
    await openDetail(user1Page, task.title);
    await expect(conversation(user1Page)).toHaveCount(0);
    await expect(user1Page.getByRole("textbox", { name: /^Message / })).toHaveCount(0);
  });
});
