// Before/after clips of the sheets closing, the toasts fanning out and the picture viewer fading.
// Run once per version of the app:
//   node_modules/.bin/tsx evidence/ui-motion.ts --url http://localhost:5301 --files <dir> --out .evidence/ui-motion/before
// <dir> holds land.jpg and tall.jpg.
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, devices, type Locator, type Page } from "@playwright/test";
import { startsWith, taskRow } from "../helpers/app";
import { createTimeline, enableDemoClicks, showCaption } from "../helpers/demo";
import { startEventStream } from "../helpers/event-stream";
import { mockApi, mockData } from "../helpers/mock-api";

const arg = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) throw new Error(`missing --${name}`);
  return process.argv[index + 1]!;
};
const BASE_URL = arg("url");
const FILES = arg("files");
const OUT = arg("out");
// The CSP `vp preview` sends names it as the bucket's origin
const BUCKET = process.env.AWS_ENDPOINT_URL_S3 ?? "https://bucket.mock";
const AT = "2026-09-20T09:01:00.000Z";

const { defaultBrowserType: _, ...phone } = devices["iPhone 14"];
const desktop = { ...devices["Desktop Chrome"], viewport: { width: 1100, height: 800 } };
const stream = await startEventStream();
const browser = await chromium.launch();

const sheet = (page: Page) => page.locator('[data-slot="drawer-content"]');

const withPictures = () => {
  const data = mockData();
  data.attachments = ["land.jpg", "tall.jpg"].map((name, n) => ({
    id: `${name.split(".")[0]}-${n}`,
    taskId: "t-0",
    uploaderId: "u-mike",
    name,
    mimeType: "image/jpeg",
    size: 1_840_000,
    thumbhash: null,
    hasThumb: true,
    uploadedAt: AT,
    createdAt: `2026-09-20T09:0${n}:00.000Z`,
    updatedAt: AT,
    deletedAt: null,
  }));
  return data;
};

type Clip = (page: Page, isPhone: boolean, show: (caption: string) => Promise<void>) => unknown;

const swipeDown = async (page: Page, by: number) => {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", y = 0) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x: 195, y }],
    });
  const top = (await sheet(page).boundingBox())!.y + 18;
  await send("touchStart", top);
  for (let moved = 0; moved <= by; moved += 8) {
    await send("touchMove", top + moved);
    await page.waitForTimeout(16);
  }
  await send("touchEnd");
};

const press = (target: Locator, isPhone: boolean) => (isPhone ? target.tap() : target.click());

const openTask = async (page: Page, title: string, isPhone: boolean) => {
  await press(
    taskRow(page, title)
      .getByRole("button", { name: startsWith(title) })
      .first(),
    isPhone,
  );
  await sheet(page).waitFor();
  await page.waitForTimeout(900);
};

const clips: Record<string, Clip> = {
  "task-sheet-closing": async (page, isPhone, show) => {
    await openTask(page, "Book flights", isPhone);
    await show(isPhone ? "Swiping a task down" : "Escape closes a task");
    await page.waitForTimeout(700);
    if (isPhone) await swipeDown(page, 320);
    else await page.keyboard.press("Escape");
    await page.waitForTimeout(1200);
    await openTask(page, "Pick up dry cleaning", isPhone);
    await show("Back");
    await page.waitForTimeout(700);
    await page.goBack();
    await page.waitForTimeout(1200);
    await openTask(page, "Pick up dry cleaning", isPhone);
    await show("Deleting it from inside");
    await page.waitForTimeout(700);
    await press(sheet(page).getByRole("button", { name: "Delete task" }), isPhone);
    await page.waitForTimeout(1500);
  },
  "share-list-closing": async (page, isPhone, show) => {
    if (isPhone) {
      await page.getByTestId("category-nav-trigger").tap();
      const lists = page.getByRole("dialog", { name: "Lists" });
      await lists.waitFor();
      await page.waitForTimeout(700);
      await lists
        .locator("div", { has: page.getByRole("button", { name: /^Home/ }) })
        .last()
        .getByRole("button", { name: "List options" })
        .tap();
      await page.waitForTimeout(700);
      await page.getByTestId("category-share-btn").tap();
    } else {
      const pill = page
        .getByTestId("category-sidebar")
        .locator(".group\\/pill")
        .filter({ hasText: "Home" });
      await pill.hover();
      await pill.getByRole("button", { name: "List options" }).click();
      await page.getByTestId("category-share-btn").click();
    }
    await page.waitForTimeout(1000);
    await show("Closing the share sheet");
    await page.waitForTimeout(700);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(1200);
  },
  "toasts-fanning-out": async (page, isPhone, show) => {
    for (const title of ["Renew passport", "Pick up dry cleaning", "Call the plumber about"])
      await press(taskRow(page, title).getByRole("checkbox").first(), isPhone);
    await page.waitForTimeout(900);
    await show(isPhone ? "Tapping stacked toasts" : "Hovering stacked toasts");
    const front = page.locator("[data-toast-undo]", { hasText: "Call the plumber" });
    const box = (await front.boundingBox())!;
    if (isPhone) await page.touchscreen.tap(box.x + 40, box.y + box.height / 2);
    else await page.mouse.move(box.x + 60, box.y + box.height / 2, { steps: 12 });
    await page.waitForTimeout(1200);
    const undo = page
      .locator("[data-toast-undo]", { hasText: "Renew passport" })
      .getByRole("button", { name: "Undo" });
    const at = (await undo.boundingBox())!;
    const x = at.x + at.width / 2;
    const y = at.y + at.height / 2;
    if (isPhone) await page.touchscreen.tap(x, y);
    else {
      await page.mouse.move(x, y, { steps: 30 });
      await page.waitForTimeout(300);
      await page.mouse.click(x, y);
    }
    await page.waitForTimeout(1800);
  },
  "picture-viewer-closing": async (page, isPhone, show) => {
    await openTask(page, "Book flights", isPhone);
    await press(sheet(page).getByRole("button", { name: "land.jpg", exact: true }), isPhone);
    await page.waitForTimeout(1000);
    await show("Closing a picture");
    await page.waitForTimeout(700);
    await press(page.getByRole("button", { name: "Close", exact: true }).last(), isPhone);
    await page.waitForTimeout(1200);
  },
};

for (const [device, isPhone] of [
  [phone, true],
  [desktop, false],
] as const)
  for (const [name, clip] of Object.entries(clips)) {
    const dir = `${OUT}/${isPhone ? "phone" : "desktop"}-${name}`;
    mkdirSync(dir, { recursive: true });
    const context = await browser.newContext({
      ...device,
      colorScheme: "dark",
      serviceWorkers: "block",
      recordVideo: { dir, size: device.viewport },
    });
    const page = await context.newPage();
    const timeline = createTimeline(`${dir}/timeline.json`);
    await page.addInitScript("globalThis.__name = (fn) => fn");
    await enableDemoClicks(page);
    await mockApi(page, { data: withPictures(), attachments: true });
    await page.route("**/api/attachments/urls", (route) => {
      const { ids, variant } = route.request().postDataJSON() as { ids: string[]; variant: string };
      return route.fulfill({ json: ids.map((id) => ({ id, url: `${BUCKET}/${variant}/${id}` })) });
    });
    await page.route(`${BUCKET}/**`, (route) => {
      const id = new URL(route.request().url()).pathname.split("/").at(-1)!;
      return route.fulfill({
        contentType: "image/jpeg",
        headers: { "access-control-allow-origin": "*" },
        body: readFileSync(join(FILES, `${id.split("-")[0]}.jpg`)),
      });
    });
    await stream.holdOpen(page);
    await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("[data-task-id]", { timeout: 15000 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(700);
    let showing = false;
    await clip(page, isPhone, async (caption) => {
      await showCaption(page, caption);
      if (!showing) timeline.show();
      showing = true;
    });
    timeline.save();
    const recording = page.video();
    await context.close();
    await recording?.saveAs(`${dir}/video.webm`);
  }

await browser.close();
stream.close();
