import { test, expect, type Page } from "./fixtures";
import { addList, addTask, apiRequest, newId, tasksOf } from "./helpers/api";
import { startsWith, taskRow } from "./helpers/app";
import { listenLive } from "./helpers/live";

// How a phone's sheets close; the rest of what's typed is in unsaved-typing.spec.ts
test.skip(({ isMobile }) => !isMobile, "touch only");

const sheet = (page: Page) => page.locator('[data-slot="drawer-content"]');

// Real touch events, which the sheet's swipe listens for
const swipeAway = async (page: Page) => {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", x = 0, y = 0) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x, y }],
    });
  await expect(sheet(page)).toHaveCount(1);
  await expect.poll(() => sheet(page).evaluate((el) => el.getAnimations().length)).toBe(0);
  const box = (await sheet(page).boundingBox())!;
  const x = box.x + box.width / 2;
  let y = box.y + 18;
  await send("touchStart", x, y);
  for (let i = 0; i < 14; i++) await send("touchMove", x, (y += 25));
  await send("touchEnd");
};

const WAYS: [string, (page: Page) => Promise<unknown>][] = [
  ["a swipe", swipeAway],
  ["Back", (page) => page.goBack()],
];

for (const [how, close] of WAYS) {
  test(`a task's details being typed are saved when ${how} closes the sheet`, async ({
    user1Page: page,
    user1Auth: { token },
  }) => {
    const task = await addTask(token, { title: `Task ${newId().slice(0, 8)}` });
    await listenLive(page).open();
    await taskRow(page, task.title)
      .getByRole("button", { name: startsWith(task.title) })
      .tap();
    const details = sheet(page).getByRole("textbox", { name: "Details" });
    await details.tap();
    await details.fill("Typed, then closed");
    await close(page);
    await expect(sheet(page)).toHaveCount(0);
    await expect
      .poll(async () => (await tasksOf(token)).find((t) => t.id === task.id)?.description)
      .toBe("Typed, then closed");
  });

  test(`a list's new name is saved when ${how} closes the lists`, async ({
    user1Page: page,
    user1Auth: { token },
  }) => {
    const before = `List ${newId().slice(0, 8)}`;
    const after = `Renamed ${newId().slice(0, 8)}`;
    const { id } = await addList(token, before);
    await listenLive(page).open();
    await page.getByTestId("category-nav-trigger").tap();
    await page
      .locator("div")
      .filter({ has: page.getByRole("button", { name: startsWith(before) }) })
      .filter({ has: page.getByRole("button", { name: "List options" }) })
      .last()
      .getByRole("button", { name: "List options" })
      .tap();
    await page.getByRole("button", { name: "Rename", exact: true }).tap();
    const name = page.getByRole("textbox", { name: "List name" });
    await expect(name).toHaveValue(before);
    await name.fill(after);
    await close(page);
    await expect(sheet(page)).toHaveCount(0);
    await expect
      .poll(async () => {
        const lists = await apiRequest<{ id: string; name: string }[]>(
          "GET",
          "/api/categories",
          undefined,
          token,
        );
        return lists.find((list) => list.id === id)?.name;
      })
      .toBe(after);
  });
}
