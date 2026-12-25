import type { Locator, Page } from "@playwright/test";

export const createTask = async (page: Page, text: string): Promise<void> => {
  await page.fill("#add-task-input", text);
  await page.keyboard.press("Enter");
};

/** `"sidebar"` is the desktop form; `"sheet"` is the touch one, which must already be open. */
export const createCategory = async (
  page: Page,
  name: string,
  context: "sidebar" | "sheet",
): Promise<void> => {
  if (context === "sidebar") {
    await page.getByTestId("category-sidebar").getByLabel("Add list").click();
    await page.locator('input[placeholder="Name..."]').fill(name);
  } else {
    await page.getByRole("button", { name: "Add list" }).tap();
    await page.locator('input[placeholder="List name..."]').fill(name);
  }
  await page.keyboard.press("Enter");
};

/** A pattern for a name that begins with `text`, as a task row's button is named after its title */
export const startsWith = (text: string) =>
  new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);

export const tapAddLine = (
  sheet: Locator,
  line:
    | "Add a date"
    | "Share"
    | "Share with someone else"
    | "Assign"
    | "Add a subtask"
    | "Add a note",
) => sheet.getByRole("button", { name: line, exact: true }).click();

export const openListPicker = (sheet: Locator) =>
  sheet.getByRole("combobox", { name: "List" }).click();

export const taskRow = (page: Page, title: string) =>
  page.locator("[data-task-id]", { hasText: title }).first();
