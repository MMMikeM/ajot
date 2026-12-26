import type { Locator, Page, TestInfo } from "@playwright/test";
import { test, expect } from "./fixtures";
import { startsWith, taskRow } from "./helpers/app";
import { mockApi, mockData, openList } from "./helpers/mock-api";
import { S3_URL } from "./helpers/stack";

const sheet = (page: Page) => page.locator('[data-slot="drawer-content"]');

const titleOf = (page: Page, title: string) =>
  taskRow(page, title)
    .getByRole("button", { name: startsWith(title) })
    .first();

const isMobile = (testInfo: TestInfo) => testInfo.project.name === "mobile";

// All touch on a phone: Chromium sends the page a mouse move from wherever a mouse last clicked
const press = (target: Locator, testInfo: TestInfo) =>
  isMobile(testInfo) ? target.tap() : target.click();

const centreOf = async (target: Locator) => {
  const box = (await target.boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2] as const;
};

const settled = async (target: Locator) => {
  // Until this goes, it hasn't begun to open, so it has no animation to wait for
  await expect(target).not.toHaveAttribute("data-starting-style");
  await expect
    .poll(() => target.evaluate((el) => el.getAnimations().length === 0 && el.isConnected))
    .toBe(true);
};

const openTask = async (page: Page, title: string) => {
  await titleOf(page, title).click();
  await expect(sheet(page)).toBeVisible();
  await settled(sheet(page));
};

type Frame = { top: number; opacity: number; text: string; images: number };

/** What the open sheet or dialog shows on each frame from when it starts closing until it's gone */
const watchClosing = async (popup: Locator) => {
  const page = popup.page();
  const openTop = await popup.evaluate((el) => {
    const frames: Frame[] = [];
    (window as { closingFrames?: Frame[] }).closingFrames = frames;
    requestAnimationFrame(function frame() {
      if (!el.isConnected) return;
      if (el.hasAttribute("data-closed"))
        frames.push({
          top: el.getBoundingClientRect().top,
          opacity: Number(getComputedStyle(el).opacity),
          text: el.textContent ?? "",
          images: el.querySelectorAll("img").length,
        });
      requestAnimationFrame(frame);
    });
    return el.getBoundingClientRect().top;
  });
  const frames = async () => {
    await expect(popup).toHaveCount(0);
    return page.evaluate(() => (window as { closingFrames?: Frame[] }).closingFrames!);
  };
  return {
    openTop,
    frames,
    /** It was still in the page while it slid, and got to the bottom before it went */
    expectSlid: async () => {
      const tops = (await frames()).map((frame) => frame.top);
      expect(new Set(tops.map(Math.round)).size).toBeGreaterThan(2);
      const { height } = page.viewportSize()!;
      expect(tops.at(-1)).toBeGreaterThan(openTop + (height - openTop) * 0.8);
    },
  };
};

/** One entry was taken off as the sheet closed, no more and no fewer */
const expectOneBackLeaves = async (page: Page) => {
  await expect(page).toHaveURL(/\/$/);
  await page.goBack();
  await expect(page).not.toHaveURL(/localhost/);
};

const touches = async (page: Page) => {
  const cdp = await page.context().newCDPSession(page);
  return (type: "touchStart" | "touchMove" | "touchEnd", x = 0, y = 0) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x, y }],
    });
};

/** Drags the sheet's handle down, stopping `by` pixels from where it started, and lets go */
const swipeDown = async (page: Page, by: number) => {
  const box = (await sheet(page).boundingBox())!;
  const send = await touches(page);
  const x = box.x + box.width / 2;
  await send("touchStart", x, box.y + 18);
  for (let moved = 0; moved <= by; moved += 20) await send("touchMove", x, box.y + 18 + moved);
  await send("touchEnd");
};

const pressAway = async (page: Page, testInfo: TestInfo) =>
  isMobile(testInfo) ? page.touchscreen.tap(195, 20) : page.mouse.click(20, 200);

const TASK = "Pick up dry cleaning";
const OTHER = "Renew passport";

test.describe("closing a task", () => {
  const ways: [string, (page: Page, testInfo: TestInfo) => Promise<unknown>][] = [
    ["Escape", (page) => page.keyboard.press("Escape")],
    ["a press beside it", pressAway],
    [
      "its Close button",
      async (page) => {
        await sheet(page).getByRole("button", { name: "Close", exact: true }).focus();
        await page.keyboard.press("Enter");
      },
    ],
    ["Back", (page) => page.goBack()],
    [
      "deleting the task",
      (page) => sheet(page).getByRole("button", { name: "Delete task" }).click(),
    ],
  ];
  for (const [way, close] of ways)
    test(`${way} slides the sheet away, and one Back then leaves`, async ({ page }, testInfo) => {
      await openList(page);
      await openTask(page, TASK);
      const closing = await watchClosing(sheet(page));
      await close(page, testInfo);
      await closing.expectSlid();
      await expectOneBackLeaves(page);
    });

  test("a swipe carries on from where the finger let go", async ({ page }, testInfo) => {
    test.skip(!isMobile(testInfo), "a swipe is a touch gesture");
    await openList(page);
    await openTask(page, TASK);
    const closing = await watchClosing(sheet(page));
    await swipeDown(page, 200);
    await closing.expectSlid();
    const [first] = await closing.frames();
    expect(first!.top).toBeGreaterThan(closing.openTop + 150);
    await expectOneBackLeaves(page);
  });

  test("installed and opened on a task, as a notification does, it closes onto the list", async ({
    page,
  }, testInfo) => {
    test.skip(!isMobile(testInfo), "installed to a phone's home screen");
    await page.addInitScript(() => {
      const matchMedia = window.matchMedia.bind(window);
      window.matchMedia = (query: string) =>
        query === "(display-mode: standalone)"
          ? Object.defineProperty(matchMedia(query), "matches", { value: true })
          : matchMedia(query);
    });
    const data = await mockApi(page);
    const { id } = data.tasks.find((t) => t.title === TASK)!;
    await page.goto(`/task/${id}`, { waitUntil: "domcontentloaded" });
    await expect(sheet(page)).toBeVisible();
    await settled(sheet(page));
    await pressAway(page, testInfo);
    await expect(page).toHaveURL(/\/$/);
    await expect(sheet(page)).toHaveCount(0);
    const asksFirst = page.locator("[data-toast-undo]", { hasText: "Press back again to leave" });
    await expect(asksFirst).toHaveCount(0);
    await page.goBack();
    await expect(asksFirst).toHaveCount(1);
    await expect(sheet(page)).toHaveCount(0);
    await page.goBack();
    await expect(page).not.toHaveURL(/localhost/);
  });

  test("a task deleted on another device slides away, and one Back then leaves", async ({
    page,
  }) => {
    const data = await mockApi(page);
    let deleted = () => {};
    const deletion = new Promise<void>((resolve) => (deleted = resolve));
    await page.route(
      "**/api/events*",
      async (route) => {
        await deletion;
        const [gone] = data.tasks.splice(
          data.tasks.findIndex((t) => t.title === TASK),
          1,
        );
        const change = { model: "tasks", action: "delete", data: { id: gone!.id } };
        await route.fulfill({
          headers: { "content-type": "text/event-stream" },
          body: `retry: 60000\n\nevent: data-changed\ndata: ${JSON.stringify(change)}\n\n`,
        });
      },
      { times: 1 },
    );
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await openTask(page, TASK);
    const closing = await watchClosing(sheet(page));
    deleted();
    await closing.expectSlid();
    expect((await closing.frames()).at(-1)!.text).toContain(TASK);
    await expectOneBackLeaves(page);
  });

  test("with reduced motion it fades in place", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openList(page);
    await openTask(page, TASK);
    const closing = await watchClosing(sheet(page));
    await page.keyboard.press("Escape");
    const frames = await closing.frames();
    expect(new Set(frames.map((frame) => Math.round(frame.top)))).toEqual(
      new Set([Math.round(closing.openTop)]),
    );
    expect(frames.at(-1)!.opacity).toBeLessThan(0.5);
  });

  for (const [which, next] of [
    ["another task", OTHER],
    ["the same task", TASK],
  ] as const)
    test(`${which} can be opened before the sheet has gone`, async ({ page }, testInfo) => {
      await openList(page);
      // By place, since a locator would wait for the sheet to be out of the way
      const [x, y] = await centreOf(titleOf(page, next));
      await openTask(page, TASK);
      await page.keyboard.press("Escape");
      await expect(page).toHaveURL(/\/$/);
      if (isMobile(testInfo)) await page.touchscreen.tap(x, y);
      else await page.mouse.click(x, y);
      await expect(page).toHaveURL(/\/task\//);
      await expect(page.getByRole("dialog", { name: next })).toBeVisible();
      await expect(sheet(page)).toHaveAttribute("data-open");
      await settled(sheet(page));
      await expect(sheet(page)).toHaveAttribute("data-open");
      await page.keyboard.press("Escape");
      await expect(sheet(page)).toHaveCount(0);
      await expectOneBackLeaves(page);
    });

  test("another task opened before the sheet has gone starts at its top", async ({
    page,
  }, testInfo) => {
    const data = mockData();
    for (const task of data.tasks) task.description = "One more line\n".repeat(60);
    await openList(page, { data });
    const [x, y] = await centreOf(titleOf(page, OTHER));
    await openTask(page, TASK);
    const scrolled = () =>
      sheet(page).evaluate((el) =>
        Math.max(...[...el.querySelectorAll("*")].map((child) => child.scrollTop)),
      );
    await sheet(page).getByRole("button", { name: "Add a note" }).scrollIntoViewIfNeeded();
    expect(await scrolled()).toBeGreaterThan(100);
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/$/);
    if (isMobile(testInfo)) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
    await expect(page.getByRole("dialog", { name: OTHER })).toBeVisible();
    await settled(sheet(page));
    expect(await scrolled()).toBe(0);
  });

  test("Back pressed again while it closes leaves, as one more Back should", async ({ page }) => {
    await openList(page);
    await openTask(page, TASK);
    await page.goBack();
    await page.goBack();
    await expect(page).not.toHaveURL(/localhost/);
  });

  test("the keyboard is back on the row at once, so the arrows work straight away", async ({
    page,
  }, testInfo) => {
    test.skip(isMobile(testInfo), "a phone has no arrow keys");
    await openList(page);
    const checkbox = taskRow(page, OTHER).getByRole("checkbox").first();
    await page.keyboard.press("Shift");
    await checkbox.focus();
    await page.keyboard.press("Enter");
    await expect(sheet(page)).toBeVisible();
    await settled(sheet(page));
    await page.keyboard.press("Escape");
    await expect(checkbox).toBeFocused();
    await expect(sheet(page)).toHaveCount(1);
    await page.keyboard.press("ArrowDown");
    await expect(taskRow(page, TASK).getByRole("checkbox").first()).toBeFocused();
    await expect(sheet(page)).toHaveCount(0);
    await expect(taskRow(page, TASK).getByRole("checkbox").first()).toBeFocused();
  });

  test("a title still being typed is saved", async ({ page }) => {
    await openList(page);
    await openTask(page, TASK);
    const title = sheet(page).getByRole("textbox", { name: "Title" });
    await title.fill("Pick up dry cleaning and shirts");
    const saved = page.waitForRequest(
      (req) => req.method() === "PUT" && req.url().endsWith("/api/tasks"),
    );
    await page.keyboard.press("Escape");
    expect((await saved).postDataJSON()).toMatchObject({
      title: "Pick up dry cleaning and shirts",
    });
    await expect(sheet(page)).toHaveCount(0);
    await expect(titleOf(page, "Pick up dry cleaning and shirts")).toBeVisible();
  });

  test("Undo after deleting is where the list's toasts are, not where the sheet's were", async ({
    page,
  }) => {
    await openList(page);
    await openTask(page, TASK);
    await sheet(page).getByRole("button", { name: "Delete task" }).click();
    const toast = page.locator("[data-toast-undo]", { hasText: `“${TASK}” deleted` });
    await expect(toast).toBeVisible();
    const whileClosing = await toast.evaluate((el) => {
      const viewport = el.parentElement!;
      return { top: getComputedStyle(viewport).top, bottom: getComputedStyle(viewport).bottom };
    });
    await expect(sheet(page)).toHaveCount(0);
    expect(
      await toast.evaluate((el) => {
        const viewport = el.parentElement!;
        return { top: getComputedStyle(viewport).top, bottom: getComputedStyle(viewport).bottom };
      }),
    ).toEqual(whileClosing);
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(titleOf(page, TASK)).toBeVisible();
  });
});

for (const [way, close] of [
  ["Escape", (page: Page) => page.keyboard.press("Escape")],
  ["Back", (page: Page) => page.goBack()],
] as const)
  test(`${way} slides the share sheet away with its list still named`, async ({
    page,
  }, testInfo) => {
    await openList(page);
    if (isMobile(testInfo)) {
      await page.getByTestId("category-nav-trigger").click();
      const lists = page.getByRole("dialog", { name: "Lists" });
      await expect(lists).toBeVisible();
      await settled(lists);
      await lists
        .locator("div", { has: page.getByRole("button", { name: /^Home/ }) })
        .last()
        .getByRole("button", { name: "List options" })
        .click();
    } else {
      const pill = page
        .getByTestId("category-sidebar")
        .locator(".group\\/pill")
        .filter({ hasText: "Home" });
      await pill.hover();
      await pill.getByRole("button", { name: "List options" }).click();
    }
    await page.getByTestId("category-share-btn").click();
    const share = sheet(page).filter({ hasText: /^Share list/ });
    await expect(share).toHaveCount(1);
    await expect(share).toHaveAttribute("data-open");
    await settled(share);
    const closing = await watchClosing(share);
    await close(page);
    await closing.expectSlid();
    for (const frame of await closing.frames()) expect(frame.text).toMatch(/^Share listHome/);
    if (!isMobile(testInfo)) return;
    const lists = page.getByRole("dialog", { name: "Lists" });
    await expect(lists).toHaveAttribute("data-open");
    await expect.poll(() => page.evaluate(() => history.state?.["ajot-sheet"])).toBe(1);
    await page.goBack();
    await expect(lists).toHaveCount(0);
    await expectOneBackLeaves(page);
  });

test.describe("several toasts", () => {
  const TICKED = ["Renew passport", "Pick up dry cleaning", "Call the plumber about"];
  const toastOf = (page: Page, title: string) =>
    page.locator("[data-toast-undo]", { hasText: title });

  // On Linux, headless Chromium follows a tap with a mouse move to 0,0, where it thinks the cursor
  // is, which folds the toasts as if a pointer had left them. A phone has no cursor.
  test.beforeEach(async ({ page }, testInfo) => {
    if (!isMobile(testInfo)) return;
    await page.addInitScript(() => {
      for (const type of ["mouseout", "mouseover", "mousemove"] as const)
        window.addEventListener(
          type,
          (event) => {
            if (event.clientX === 0 && event.clientY === 0) event.stopImmediatePropagation();
          },
          true,
        );
    });
  });

  const tickThree = async (page: Page, testInfo: TestInfo) => {
    await openList(page);
    for (const title of TICKED)
      await press(taskRow(page, title).getByRole("checkbox").first(), testInfo);
    for (const title of TICKED) await expect(toastOf(page, title)).toHaveCount(1);
    await settled(toastOf(page, TICKED[2]!));
  };

  const expectOnScreen = async (target: Locator) => {
    const page = target.page();
    await settled(target);
    const box = (await target.boundingBox())!;
    const { width, height } = page.viewportSize()!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
  };

  const expectTopmost = (button: Locator) =>
    expect
      .poll(() =>
        button.evaluate((el) => {
          const box = el.getBoundingClientRect();
          const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
          return el.contains(hit);
        }),
      )
      .toBe(true);

  test("hovering fans them out, and the oldest one's Undo works", async ({ page }, testInfo) => {
    test.skip(isMobile(testInfo), "a phone has no hover");
    await tickThree(page, testInfo);
    await toastOf(page, TICKED[2]!).hover();
    const oldest = toastOf(page, TICKED[0]!);
    for (const title of TICKED) await expectOnScreen(toastOf(page, title));
    const undo = oldest.getByRole("button", { name: "Undo" });
    await expectTopmost(undo);
    // A pointer crosses the gaps between them slowly, and they mustn't fold away under it
    const box = (await undo.boundingBox())!;
    const start = (await toastOf(page, TICKED[2]!).boundingBox())!;
    const x = box.x + box.width / 2;
    for (let y = start.y + start.height / 2; y > box.y + box.height / 2; y -= 2) {
      await page.mouse.move(x, y);
      await expect(oldest).toHaveAttribute("data-expanded");
    }
    await undo.click();
    await expect(titleOf(page, TICKED[0]!)).toBeVisible();
  });

  test("a tap on them fans them out, and a tap elsewhere folds them back", async ({
    page,
  }, testInfo) => {
    test.skip(!isMobile(testInfo), "touch only");
    await tickThree(page, testInfo);
    const front = (await toastOf(page, TICKED[2]!).boundingBox())!;
    const oldest = toastOf(page, TICKED[0]!);
    await page.touchscreen.tap(front.x + 24, front.y + front.height / 2);
    for (const title of TICKED) await expectOnScreen(toastOf(page, title));
    const undo = oldest.getByRole("button", { name: "Undo" });
    await expectTopmost(undo);

    await page.touchscreen.tap(195, 60);
    await expect(oldest).not.toHaveAttribute("data-expanded");
    await page.touchscreen.tap(front.x + 24, front.y + front.height / 2);
    await expectTopmost(undo);
    await undo.tap();
    await expect(titleOf(page, TICKED[0]!)).toBeVisible();
  });

  test("the keyboard reaches every Undo, each in view as it's focused", async ({
    page,
  }, testInfo) => {
    test.skip(isMobile(testInfo), "a phone has no F6");
    await tickThree(page, testInfo);
    await page.keyboard.press("F6");
    const oldest = toastOf(page, TICKED[0]!).getByRole("button", { name: "Undo" });
    for (let presses = 0; presses < 8; presses++) {
      if (await oldest.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press("Tab");
    }
    await expect(oldest).toBeFocused();
    await expectTopmost(oldest);
    await page.keyboard.press("Enter");
    await expect(titleOf(page, TICKED[0]!)).toBeVisible();
  });

  test("over an open task they fan out on screen, clear of each other", async ({
    page,
  }, testInfo) => {
    await openList(page);
    await press(titleOf(page, "Book flights"), testInfo);
    await expect(sheet(page)).toBeVisible();
    await settled(sheet(page));
    const done = sheet(page).getByRole("checkbox", { name: "Mark done" });
    for (let ticks = 0; ticks < 3; ticks++) await press(done, testInfo);
    const toasts = page.locator("[data-toast-undo]");
    await expect(toasts).toHaveCount(3);
    const front = toasts.first();
    await settled(front);
    if (isMobile(testInfo)) {
      const box = (await front.boundingBox())!;
      await page.touchscreen.tap(box.x + 24, box.y + box.height / 2);
    } else await front.hover();
    for (const toast of await toasts.all()) {
      await expectOnScreen(toast);
      await expectTopmost(toast.getByRole("button", { name: "Undo" }));
    }
    await expect(sheet(page)).toHaveAttribute("data-open");
  });
});

test.describe("the picture viewer", () => {
  const PIXEL = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGO4o6EBRwzEcQDzAxLBI9OCRQAAAABJRU5ErkJggg==",
    "base64",
  );
  const AT = "2026-09-20T09:01:00.000Z";

  const openTaskWithPictures = async (page: Page, names: string[]) => {
    const data = mockData();
    data.attachments = names.map((name, n) => ({
      id: `a-${n}`,
      taskId: "t-0",
      uploaderId: "u-mike",
      name,
      mimeType: "image/png",
      size: 1_840_000,
      thumbhash: null,
      hasThumb: true,
      uploadedAt: AT,
      createdAt: `2026-09-20T09:0${n}:00.000Z`,
      updatedAt: AT,
      deletedAt: null,
    }));
    await mockApi(page, { data, attachments: true });
    await page.route("**/api/attachments/urls", (route) => {
      const { ids, variant } = route.request().postDataJSON() as { ids: string[]; variant: string };
      return route.fulfill({ json: ids.map((id) => ({ id, url: `${S3_URL}/${variant}/${id}` })) });
    });
    await page.route(`${S3_URL}/**`, (route) =>
      route.fulfill({
        contentType: "image/png",
        headers: { "access-control-allow-origin": "*" },
        body: PIXEL,
      }),
    );
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await openTask(page, "Book flights");
  };

  const openPicture = async (page: Page, name: string) => {
    await sheet(page).getByRole("button", { name, exact: true }).click();
    const viewer = page.getByRole("dialog", { name, exact: true });
    await expect(viewer.getByRole("img", { name })).toBeVisible();
    await settled(viewer);
    return viewer;
  };

  test("keeps its picture until it has faded out", async ({ page }) => {
    await openTaskWithPictures(page, ["photo.png", "other.png"]);
    const viewer = await openPicture(page, "photo.png");
    const closing = await watchClosing(viewer);
    await page.keyboard.press("Escape");
    const frames = await closing.frames();
    expect(frames.length).toBeGreaterThan(2);
    for (const frame of frames) expect(frame).toMatchObject({ images: 1 });
    expect(frames.at(-1)!.opacity).toBeLessThan(0.5);
    await expect(sheet(page).getByRole("button", { name: "photo.png", exact: true })).toBeFocused();
  });

  test("a picture pasted once the task is closing isn't attached to it", async ({ page }) => {
    await openTaskWithPictures(page, ["photo.png"]);
    const paste = () =>
      page.evaluate(() => {
        const clipboardData = new DataTransfer();
        clipboardData.items.add(new File(["x"], "pasted.png", { type: "image/png" }));
        const taken = !document.body.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
        );
        return { taken, sheets: document.querySelectorAll('[data-slot="drawer-content"]').length };
      });
    expect(await paste()).toEqual({ taken: true, sheets: 1 });
    await page.keyboard.press("Escape");
    expect(await paste()).toEqual({ taken: false, sheets: 1 });
  });

  test("deleting a picture leaves the keyboard on the next one", async ({ page }) => {
    await openTaskWithPictures(page, ["one.png", "two.png", "three.png"]);
    const viewer = await openPicture(page, "two.png");
    await viewer.getByRole("button", { name: "Delete attachment" }).click();
    await expect(viewer).toHaveCount(0);
    await expect(sheet(page).getByRole("button", { name: "two.png", exact: true })).toHaveCount(0);
    await expect(sheet(page).getByRole("button", { name: "three.png", exact: true })).toBeFocused();
  });

  test("deleting the only picture leaves the keyboard on Attach a file", async ({ page }) => {
    await openTaskWithPictures(page, ["photo.png"]);
    const viewer = await openPicture(page, "photo.png");
    await viewer.getByRole("button", { name: "Delete attachment" }).click();
    await expect(viewer).toHaveCount(0);
    await expect(sheet(page).getByRole("button", { name: "Attach a file" })).toBeFocused();
  });
});

test.describe("the keyboard keeps its place in the list", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(isMobile(testInfo), "a phone has no keyboard focus");
    await openList(page);
    // A key first, so the focus that follows counts as the keyboard's
    await page.keyboard.press("Shift");
  });

  const doneToggle = (page: Page) => page.getByRole("button", { name: /done \(\d+\)/i });

  test("showing and hiding Done leaves it on the Done button", async ({ page }) => {
    await doneToggle(page).focus();
    await page.keyboard.press("Enter");
    await expect(taskRow(page, "Buy oat milk")).toBeVisible();
    await expect(doneToggle(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(taskRow(page, "Buy oat milk")).toHaveCount(0);
    await expect(doneToggle(page)).toBeFocused();
  });

  test("unticking a done task moves it to the next done one, then to the Done list's end", async ({
    page,
  }) => {
    await doneToggle(page).click();
    const milk = taskRow(page, "Buy oat milk").getByRole("checkbox");
    const books = taskRow(page, "Return library books").getByRole("checkbox");
    await milk.focus();
    await page.keyboard.press("Space");
    await expect(milk).not.toBeChecked();
    await expect(books).toBeFocused();
    await page.keyboard.press("Space");
    await expect(doneToggle(page)).toHaveCount(0);
    await expect(books).not.toBeChecked();
    await expect(page.locator("#add-task-input")).toBeFocused();
  });

  test("deleting a done task moves it to the next done one", async ({ page }) => {
    await doneToggle(page).click();
    const milk = taskRow(page, "Buy oat milk");
    await milk.getByRole("button", { name: "Delete task" }).focus();
    await page.keyboard.press("Enter");
    await expect(milk).toHaveCount(0);
    await expect(taskRow(page, "Return library books").getByRole("checkbox")).toBeFocused();
  });

  test("adding a subtask in the list leaves it on Add subtask", async ({ page }) => {
    const add = taskRow(page, TASK).getByRole("button", { name: "Add subtask" });
    await add.focus();
    await page.keyboard.press("Enter");
    await page.getByPlaceholder("New subtask").fill("Collect the ticket");
    await page.keyboard.press("Enter");
    await expect(taskRow(page, "Collect the ticket")).toBeVisible();
    await expect(page.getByPlaceholder("New subtask")).toHaveCount(0);
    await expect(add).toBeFocused();
  });
});
