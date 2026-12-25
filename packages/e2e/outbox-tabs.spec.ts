import { type BrowserContext, type Request, type Route } from "@playwright/test";
import { test, expect, type Page } from "./fixtures";
import { addTask as addTaskByApi, apiRequest, tasksOf } from "./helpers/api";
import { createTask, startsWith, taskRow } from "./helpers/app";
import { listenLive } from "./helpers/live";
import { mockApi, mockData } from "./helpers/mock-api";

// What one tab does with an edit another tab made, sent or can no longer send.

test.use({ serviceWorkers: "block" });
test.setTimeout(60_000);

type Data = ReturnType<typeof mockData>;

const leads = (page: Page) =>
  page.evaluate(
    `navigator.locks.query().then((s) => s.held.some((l) => l.name === "offline-executor-leader"))`,
  );

const refuse = (route: Route) => route.abort("internetdisconnected");

const goOffline = async (pages: Page[]) => {
  for (const page of pages) await page.route("**/api/**", refuse);
  return async () => {
    for (const page of pages) {
      if (page.isClosed()) continue;
      await page.unroute("**/api/**", refuse);
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
    }
  };
};

test.describe("a second tab's edit, once the first has sent it", () => {
  const details = (page: Page) => page.getByRole("textbox", { name: "Details" });

  /** Two tabs on a task whose details say "old", the second showing it open. */
  const openInSecondTab = async (leader: Page, token: string) => {
    const title = `Overwrite ${Date.now()}`;
    const task = await addTaskByApi(token, { title, description: "old" });
    await listenLive(leader).open();
    await expect.poll(() => leads(leader)).toBe(true);
    const other = await leader.context().newPage();
    const live = listenLive(other);
    await live.open();
    await taskRow(other, title)
      .getByRole("button", { name: startsWith(title) })
      .click();
    await expect(details(other)).toHaveValue("old");
    return { title, task, other, live };
  };

  const rename = async (page: Page, title: string) => {
    const name = page.getByRole("textbox", { name: "Title" });
    await name.fill(title);
    await name.press("Enter");
  };

  const changeElsewhere = (token: string, id: string, fields: object) =>
    apiRequest("PUT", "/api/tasks", { id, updatedAt: new Date().toISOString(), ...fields }, token);

  /** Holds the answer to the first tab's edits once the server has them. */
  const holdAnswers = async (page: Page) => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let accept = () => {};
    const accepted = new Promise<void>((resolve) => (accept = resolve));
    await page.route("**/api/tasks", async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      const response = await route.fetch();
      accept();
      await held;
      await route.fulfill({ response });
    });
    return { accepted, release };
  };

  test("leaves a newer change from another device on screen", async ({
    user1Page: leader,
    user1Auth: { token },
  }) => {
    const { title, task, other, live } = await openInSecondTab(leader, token);
    const { accepted, release } = await holdAnswers(leader);
    let updatesHeard = 0;
    other.on("console", (message) => {
      if (message.text().startsWith("[sse] received tasks.update")) updatesHeard++;
    });
    await rename(other, `${title} renamed`);
    await accepted;
    await changeElsewhere(token, task.id, { description: "newer" });
    await expect.poll(() => updatesHeard).toBe(2);

    release();
    await other.waitForTimeout(2000);
    await expect(details(other)).toHaveValue("newer");
    await expect(taskRow(other, `${title} renamed`)).toBeVisible();
    live.assertAllApplied();
  });

  test("shows what another device changed while this one was offline", async ({
    user1Page: leader,
    user1Auth: { token },
  }) => {
    const { title, task, other } = await openInSecondTab(leader, token);
    await leader.context().setOffline(true);
    const reconnect = await goOffline([leader, other]);
    await changeElsewhere(token, task.id, { description: "newer" });
    await other.waitForTimeout(50);
    await rename(other, `${title} renamed`);
    await leader.context().setOffline(false);
    await reconnect();

    const stored = async () => (await tasksOf(token)).find((t) => t.id === task.id);
    await expect
      .poll(async () => (await stored())?.title, { timeout: 20_000 })
      .toBe(`${title} renamed`);
    await expect(details(other)).toHaveValue("newer", { timeout: 15_000 });
    await other.waitForTimeout(2000);
    await expect(details(other)).toHaveValue("newer");
    await expect(taskRow(other, `${title} renamed`)).toBeVisible();
  });
});

const recordSent = (page: Page, ...logs: string[][]) => {
  page.on("response", (response) => {
    const request = response.request();
    if (!request.url().endsWith("/api/tasks") || request.method() === "GET") return;
    if (response.status() >= 400) return;
    const body = request.postDataJSON() as { title?: string; id?: string };
    for (const sent of logs) sent.push(`${request.method()} ${body.title ?? body.id}`);
  });
};

/** Keeps the tasks added, so a page that fetches them again has them. */
const storeAdds = (page: Page, data: Data) =>
  page.route("**/api/tasks", async (route) => {
    const request = route.request();
    const body = request.postDataJSON() as Data["tasks"][number] | null;
    if (request.method() === "POST" && body && !data.tasks.some((t) => t.id === body.id))
      data.tasks.push({ ...data.tasks[0], ...body });
    await route.fallback();
  });

/** What the page sends goes in `sent`, and in `sentByAll` behind what other tabs sent before. */
const open = async (context: BrowserContext, data: Data, sentByAll: string[] = []) => {
  const page = await context.newPage();
  await mockApi(page, { data });
  await storeAdds(page, data);
  const sent: string[] = [];
  recordSent(page, sent, sentByAll);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#add-task-input");
  return { page, sent };
};

const openTwo = async (context: BrowserContext) => {
  const data = mockData();
  const sentByAll: string[] = [];
  const first = await open(context, data, sentByAll);
  await expect.poll(() => leads(first.page)).toBe(true);
  const second = await open(context, data, sentByAll);
  return { first, second, sent: () => [...sentByAll] };
};

const addTask = async (page: Page, title: string) => {
  await createTask(page, title);
  await expect(taskRow(page, title)).toBeVisible();
};

const expectSentOnce = async (sent: () => string[], expected: string[]) => {
  await expect.poll(sent, { timeout: 20_000 }).toEqual(expected);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  expect(sent()).toEqual(expected);
};

/** Has the server refuse the task called this, in every tab given. */
const refuseTask = async (pages: Page[], title: string) => {
  for (const page of pages)
    await page.route("**/api/tasks", (route) =>
      (route.request().postDataJSON() as { title?: string } | null)?.title === title
        ? route.fulfill({ status: 400, json: { error: "no" } })
        : route.fallback(),
    );
};

test("a task added offline in the first tab shows in the second, and is sent once", async ({
  context,
}) => {
  const { first, second, sent } = await openTwo(context);
  const reconnect = await goOffline([first.page, second.page]);
  await addTask(first.page, "Added offline in the first tab");
  await expect(taskRow(second.page, "Added offline in the first tab")).toBeVisible();

  await reconnect();
  await expectSentOnce(sent, ["POST Added offline in the first tab"]);
  await expect(taskRow(second.page, "Added offline in the first tab")).toBeVisible();
});

test.describe("edits are sent in the order they were made", () => {
  const TITLES = [1, 2, 3, 4, 5, 6].map((n) => `Made in order ${n}`);
  const NOW = new Date("2026-11-09T10:00:00.000Z").getTime();

  const makeInOrder = async (context: BrowserContext, at: (n: number) => number) => {
    const { first, second, sent } = await openTwo(context);
    const reconnect = await goOffline([first.page, second.page]);
    for (const [n, title] of TITLES.entries()) {
      await context.clock.setFixedTime(at(n));
      await addTask(second.page, title);
    }
    // The second tab leads now, and reads them all back from storage
    await first.page.close();
    await expect.poll(() => leads(second.page)).toBe(true);
    await reconnect();
    await expectSentOnce(
      sent,
      TITLES.map((title) => `POST ${title}`),
    );
  };

  test("when made in the same millisecond", ({ context }) => makeInOrder(context, () => NOW));

  test("when the clock steps back between them", ({ context }) =>
    makeInOrder(context, (n) => NOW - n * 60_000));
});

test.describe("a tab whose connection to the browser's database has died", () => {
  /** As Safari leaves it: every use of the connection, reopened or not, fails until a reload. */
  const killOutboxDatabase = (page: Page) =>
    page.evaluate(`(() => {
      const transaction = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (...args) {
        if (this.name === "offline-transactions")
          throw new DOMException("The database connection is closing.", "InvalidStateError");
        return transaction.apply(this, args);
      };
    })()`);

  test("still shows and sends each new edit when it's the only one open", async ({ context }) => {
    const data = mockData();
    const { page, sent } = await open(context, data);
    await expect.poll(() => leads(page)).toBe(true);
    await killOutboxDatabase(page);
    await addTask(page, "First after it died");
    await addTask(page, "Second after it died");
    await expectSentOnce(() => sent, ["POST First after it died", "POST Second after it died"]);
    for (const title of ["First after it died", "Second after it died"])
      await expect(taskRow(page, title)).toBeVisible();

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(taskRow(page, "Second after it died")).toBeVisible();
    // Sent in order, so either of the others sent again would go before this one
    await addTask(page, "After reloading");
    await expect.poll(() => sent).toContain("POST After reloading");
    expect(sent).toHaveLength(3);
  });

  test("lets another tab send, and shows what the server refuses", async ({ context }) => {
    const { first, second, sent } = await openTwo(context);
    await refuseTask([first.page, second.page], "Refused");
    await killOutboxDatabase(first.page);
    await addTask(first.page, "Made as it died");
    await expect.poll(() => leads(second.page)).toBe(true);
    expect(await leads(first.page)).toBe(true);
    await addTask(first.page, "Made after it died");
    await expectSentOnce(sent, ["POST Made as it died", "POST Made after it died"]);
    expect(second.sent).toContain("POST Made after it died");
    for (const title of ["Made as it died", "Made after it died"])
      for (const { page } of [first, second]) await expect(taskRow(page, title)).toBeVisible();

    await createTask(first.page, "Refused");
    await expect(taskRow(first.page, "Refused")).toHaveCount(0);
  });

  test("has nothing it already sent sent again by the next", async ({ context }) => {
    const { first, second, sent } = await openTwo(context);
    const reconnect = await goOffline([first.page, second.page]);
    await addTask(first.page, "Saved before it died");
    await first.page.waitForTimeout(500);
    await killOutboxDatabase(first.page);

    await reconnect();
    await expectSentOnce(sent, ["POST Saved before it died"]);
    await first.page.close();
    await expect.poll(() => leads(second.page)).toBe(true);
    await second.page.reload({ waitUntil: "domcontentloaded" });
    await expect(taskRow(second.page, "Saved before it died")).toBeVisible();
    // Sent in order, so the other sent again would go before this one
    await addTask(second.page, "After reloading");
    await expect.poll(sent).toContain("POST After reloading");
    expect(sent()).toEqual(["POST Saved before it died", "POST After reloading"]);
  });

  test("sends nothing twice when it leads again", async ({ context }) => {
    const { first, second, sent } = await openTwo(context);
    const reconnect = await goOffline([first.page, second.page]);
    await addTask(first.page, "Queued before it died");
    await killOutboxDatabase(first.page);
    await addTask(first.page, "Queued as it died");
    await expect.poll(() => leads(second.page)).toBe(true);
    await addTask(second.page, "Queued in the second tab");
    await reconnect();
    const queued = [
      "POST Queued before it died",
      "POST Queued as it died",
      "POST Queued in the second tab",
    ];
    await expectSentOnce(sent, queued);

    await second.page.close();
    await addTask(first.page, "Made once it leads again");
    await expectSentOnce(sent, [...queued, "POST Made once it leads again"]);
  });
});

test.describe("a tab the device has suspended", () => {
  const isAdd = (request: Request) =>
    request.method() === "POST" && request.url().endsWith("/api/tasks");

  /** As iOS does: nothing runs in it, and it had no word of it. Returns what wakes it. */
  const stop = async (page: Page) => {
    const cdp = await page.context().newCDPSession(page);
    const stopped = new Promise((resolve) => cdp.once("Debugger.paused", resolve));
    await cdp.send("Debugger.enable");
    await page.evaluate(() => {
      setTimeout(() => {
        // eslint-disable-next-line no-debugger -- stops the page here
        debugger;
      });
    });
    await stopped;
    return async () => {
      await cdp.send("Debugger.resume");
      await cdp.detach();
    };
  };

  // Each is set up before the tab has an edit to send, and returns what suspends it.

  const stopBetweenTries = async (page: Page) => {
    let refused = 0;
    page.on("requestfailed", (request) => {
      if (isAdd(request)) refused++;
    });
    return async () => {
      // Seconds apart by now: a tab stopped as it writes to the outbox's database keeps the
      // others from writing to it too
      await expect.poll(() => refused, { timeout: 15_000 }).toBeGreaterThanOrEqual(3);
      await page.waitForTimeout(300);
      return stop(page);
    };
  };

  const stopWhileSending = async (page: Page) => {
    let send = (_route: Route) => {};
    const sending = new Promise<Route>((resolve) => (send = resolve));
    await page.route("**/api/tasks", (route) => send(route), { times: 1 });
    return async () => {
      const route = await sending;
      const wake = await stop(page);
      await route.abort("internetdisconnected");
      return wake;
    };
  };

  // As Chrome does, which tells the page. It freezes no page on screen, as Playwright's always
  // are, so this one only hears of it.
  const freeze = async (page: Page) => async () => {
    await page.evaluate(() => document.dispatchEvent(new Event("freeze")));
    return () => page.evaluate(() => void document.dispatchEvent(new Event("resume")));
  };

  for (const [when, setUp] of [
    ["between two tries at sending", stopBetweenTries],
    ["while sending", stopWhileSending],
    ["with a warning", freeze],
  ] as const)
    test(`${when} doesn't hold up another tab's edits, nor send them again once it wakes`, async ({
      context,
    }) => {
      const { first, second, sent } = await openTwo(context);
      await goOffline([first.page, second.page]);
      const suspend = await setUp(first.page);
      await addTask(first.page, "Queued before it slept");
      await expect(taskRow(second.page, "Queued before it slept")).toBeVisible();
      const wake = await suspend();

      await addTask(second.page, "Made while it slept");
      // Online too, so what it does first as it wakes is try to send again
      for (const { page } of [first, second]) await page.unroute("**/api/**", refuse);
      await expect.poll(() => leads(second.page), { timeout: 10_000 }).toBe(true);
      await second.page.evaluate(() => window.dispatchEvent(new Event("online")));
      const queued = ["POST Queued before it slept", "POST Made while it slept"];
      await expectSentOnce(sent, queued);
      expect(second.sent).toEqual(queued);

      await wake();
      await addTask(first.page, "Made once it woke");
      await expectSentOnce(sent, [...queued, "POST Made once it woke"]);
      for (const title of ["Queued before it slept", "Made while it slept", "Made once it woke"])
        await expect(taskRow(second.page, title)).toBeVisible();
      for (const title of ["Queued before it slept", "Made once it woke"])
        await expect(taskRow(first.page, title)).toBeVisible();
    });
});
