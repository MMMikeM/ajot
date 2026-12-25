import "temporal-polyfill/global";
import { expect, test } from "vite-plus/test";
import { formatDueDate, formatDueDateTime } from "./dates";

test.each(["banana", "2026-02-30", ""])("%j as a due date draws without throwing", (due) => {
  expect(formatDueDate(due)).toBeNull();
  expect(formatDueDateTime(due)).toBe(due);
});

test("a real due date reads as its day, with or without a time", () => {
  expect(formatDueDate("2020-03-09")).toMatchObject({ overdue: true });
  expect(formatDueDate("2020-03-09T09:30")).toEqual(formatDueDate("2020-03-09"));
  expect(formatDueDateTime("2020-03-09")).toContain("2020");
});
