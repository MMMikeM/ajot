import { test } from "./fixtures";
import { signIn } from "./helpers/auth";
import { expectEditsToSurviveFlight } from "./helpers/flight-mode";

// Offline, only the build's service worker can open the app, so this runs with the background
// suite: `pnpm test:e2e:background`. The extension's own page is in extension.spec.ts.

test("edits made offline are there when the app is closed and opened again, and are sent once", async ({
  page,
  context,
  user1Auth,
}) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await signIn(page, user1Auth);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.close();

  await expectEditsToSurviveFlight(context, user1Auth.token, async () => {
    const opened = await context.newPage();
    await opened.goto("/", { waitUntil: "domcontentloaded" });
    return opened;
  });
});
