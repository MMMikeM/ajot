import { test as base, type BrowserContext, type Page } from "@playwright/test";
import { watchCsp } from "./helpers/csp";
import { watchRoutes } from "./helpers/server-routes";
import { ensureMutualContacts } from "./helpers/api";
import { getOrCreateUser, signIn, type AuthResult } from "./helpers/auth";
import { USER_1, USER_2, type TestUser } from "./helpers/users";

type Fixtures = {
  user1Page: Page;
  /** In an isolated browser context, so localStorage is not shared with user1Page. */
  user2Page: Page;
};

type WorkerFixtures = {
  /** This worker's Alice, invited by USER_1. */
  user1Auth: AuthResult;
  /** This worker's Bob, invited by and a contact of this worker's Alice. */
  user2Auth: AuthResult;
};

// One pair of accounts per worker: specs clear their account's tasks and lists before each test,
// which on a shared account would delete what tests in other workers just made
const forWorker = (user: TestUser, workerIndex: number): TestUser => ({
  ...user,
  username: `${user.username}_${workerIndex}`,
});

/** For a context a spec opens itself, which the fixtures don't watch. Call what it returns last. */
export const watchContext = async (context: BrowserContext) => {
  const expectNoViolations = await watchCsp(context);
  const expectKnownRoutes = await watchRoutes(context);
  return () => {
    expectNoViolations();
    expectKnownRoutes();
  };
};

export const test = base.extend<Fixtures, WorkerFixtures>({
  context: async ({ context }, use) => {
    const expectClean = await watchContext(context);
    await use(context);
    expectClean();
  },

  user1Auth: [
    // eslint-disable-next-line no-empty-pattern -- Playwright reads fixture deps from it
    async ({}, use, workerInfo) => {
      const root = await getOrCreateUser(USER_1);
      await use(await getOrCreateUser(forWorker(USER_1, workerInfo.workerIndex), root));
    },
    { scope: "worker" },
  ],

  user2Auth: [
    async ({ user1Auth }, use, workerInfo) => {
      const user2 = await getOrCreateUser(forWorker(USER_2, workerInfo.workerIndex), user1Auth);
      await ensureMutualContacts(user1Auth.token, user2.token);
      await use(user2);
    },
    { scope: "worker" },
  ],

  user1Page: async ({ page, user1Auth }, use) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await signIn(page, user1Auth);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#add-task-input", { timeout: 10000 });
    await use(page);
  },

  user2Page: async ({ browser, user2Auth }, use) => {
    const context = await browser.newContext();
    const expectClean = await watchContext(context);
    const page = await context.newPage();
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await signIn(page, user2Auth);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#add-task-input", { timeout: 10000 });
    await use(page);
    expectClean();
    await context.close();
  },
});

export { expect, type Locator, type Page } from "@playwright/test";
