/** Where the keyboard goes when `row` leaves `list`: the rows after it, nearest first, then before */
const checkboxesAround = (list: HTMLElement, row: Element) => {
  const others = [...list.querySelectorAll<HTMLElement>('[data-slot="checkbox"]')].filter(
    (checkbox) => !row.contains(checkbox),
  );
  const isAfter = (checkbox: HTMLElement) =>
    !!(row.compareDocumentPosition(checkbox) & Node.DOCUMENT_POSITION_FOLLOWING);
  return [...others.filter(isAfter), ...others.filter((other) => !isAfter(other)).reverse()];
};

/**
 * Runs before ticking or deleting a task unmounts its row, which would drop keyboard focus to
 * <body>. Keyboard focus only: a tap focuses the checkbox on Android, and moving that focus to the
 * capture input would raise the on-screen keyboard.
 */
export const handOffRowFocus = (list: HTMLElement | null, taskId: string) => {
  const row = list?.querySelector(`[data-task-id="${CSS.escape(taskId)}"]`);
  const focused = document.activeElement;
  if (!list || !row || !focused || !row.contains(focused) || !focused.matches(":focus-visible"))
    return;

  const target = checkboxesAround(list, row)[0] ?? document.getElementById("add-task-input");
  target?.focus();
};

/**
 * Remembers what has focus, for whatever takes it to give back. Focused from the keyboard in a row
 * that has gone by then, the row next to it gets it instead.
 */
export const rememberFocus = () => {
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement)) return () => {};
  const row = focused.closest("[data-task-id]");
  const list = row?.closest("ul");
  const instead =
    row && list && focused.matches(":focus-visible")
      ? [...checkboxesAround(list, row), document.getElementById("add-task-input")]
      : [];
  return () => [focused, ...instead].find((el) => el?.isConnected)?.focus({ preventScroll: true });
};
