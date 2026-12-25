import { expect, type BrowserContext, type Page } from "@playwright/test";
import { addTask, newId, tasksOf } from "./api";
import { createTask, startsWith, taskRow } from "./app";
import { queuedEdits, savedLists } from "./device";

/** Task changes the server answered, from any page, in the order they were answered. */
const watchTaskWrites = (context: BrowserContext) => {
  const writes: string[] = [];
  context.on("response", (response) => {
    const request = response.request();
    if (request.method() === "GET" || new URL(request.url()).pathname !== "/api/tasks") return;
    const { title } = request.postDataJSON() as { title?: string };
    writes.push(`${request.method()} ${title}`);
  });
  return writes;
};

/**
 * Edits made offline are there when the app is closed and opened again, still offline, and each
 * reaches the server once when it's back online. `open` opens the app, signed in, in a new page.
 */
export const expectEditsToSurviveFlight = async (
  context: BrowserContext,
  token: string,
  open: () => Promise<Page>,
) => {
  const flight = newId().slice(0, 8);
  const packed = `Packed at home ${flight}`;
  const renamed = `Renamed on the plane ${flight}`;
  const added = `Added on the plane ${flight}`;
  const landed = `Added after landing ${flight}`;
  const { id } = await addTask(token, { title: packed });
  const writes = watchTaskWrites(context);

  const boarding = await open();
  await expect
    .poll(async () => (await savedLists(boarding)).tasks)
    .toContainEqual(expect.objectContaining({ id }));
  await context.setOffline(true);
  await createTask(boarding, added);
  await expect(taskRow(boarding, added)).toBeVisible();
  await boarding.getByRole("button", { name: startsWith(packed) }).click();
  const title = boarding.getByRole("textbox", { name: "Title" });
  await title.fill(renamed);
  await title.blur();
  await expect(taskRow(boarding, renamed)).toHaveCount(1);
  await boarding.close();

  const midair = await open();
  await expect(taskRow(midair, added)).toBeVisible();
  await expect(taskRow(midair, renamed)).toBeVisible();
  expect(writes).toEqual([]);

  await context.setOffline(false);
  await expect
    .poll(async () => (await tasksOf(token)).map((t) => t.title), { timeout: 20_000 })
    .toEqual(expect.arrayContaining([added, renamed]));
  // Edits go out in order, so either of the others sent again would go before this one
  await createTask(midair, landed);
  await expect.poll(() => writes).toContain(`POST ${landed}`);
  expect(writes).toEqual([`POST ${added}`, `PUT ${renamed}`, `POST ${landed}`]);
  await expect.poll(() => queuedEdits(midair)).toEqual([]);
};
