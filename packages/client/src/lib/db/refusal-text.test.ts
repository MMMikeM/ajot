import { expect, test } from "vite-plus/test";
import { refusalText, refusedEdit, type EditedRow } from "~/lib/db/refusal-text";

const GONE = "That task no longer exists.";

const edited = (
  id: string,
  type: EditedRow["type"],
  modified: object,
  original: object = {},
): EditedRow => ({ type, modified, original, collection: { id } });

const told = (mutationFnName: string, rows: EditedRow[], reason = GONE) =>
  refusedEdit(mutationFnName, rows, reason)!;

const renamed = (from: string, to: string) =>
  told("syncTasks", [edited("tasks", "update", { title: to }, { title: from })]);

test("a refused rename names the task as the list shows it again", () => {
  expect(refusalText([renamed("Book flights", "Book trains")])).toBe(
    `Your change to “Book flights” wasn't saved. ${GONE}`,
  );
});

test("each kind of edit says what didn't happen, to what", () => {
  const sarah = { contactUser: { name: "Sarah Murray" } };
  const outcomes = [
    told("syncTasks", [edited("tasks", "insert", { title: "Pack" })]),
    told("restoreTasks", [edited("tasks", "insert", { title: "Pack" })]),
    told("syncNotes", [edited("notes", "delete", { title: "Gate 4" })]),
    told("syncMessages", [edited("messages", "insert", { content: "On my way" })]),
    told("deleteAttachment", [edited("attachments", "delete", { name: "pass.pdf" })]),
    told("removeContact", [edited("contacts", "delete", sarah)]),
    told("restoreContact", [edited("contacts", "insert", sarah)]),
  ].map(({ outcome }) => outcome);
  expect(outcomes).toEqual([
    "Couldn't add “Pack”.",
    "Couldn't bring back “Pack”.",
    "Couldn't delete the note “Gate 4”.",
    "Your message “On my way” wasn't sent.",
    "Couldn't delete “pass.pdf”.",
    "Couldn't remove Sarah Murray.",
    "Couldn't bring back Sarah Murray.",
  ]);
});

test("a list's delete is told as the list's, not as its tasks'", () => {
  const rows = [
    edited("tasks", "delete", { title: "Reply to Priya" }),
    edited("categories", "delete", { name: "Work" }),
  ];
  expect(told("deleteCategory", rows).outcome).toBe("Couldn't delete “Work”.");
});

test("a list's sharing is told as sharing, and leaving it as leaving", () => {
  const list = { name: "Groceries" };
  const outcomeOf = (mutationFnName: string, type: EditedRow["type"]) =>
    told(mutationFnName, [edited("tasks", "update", {}), edited("categories", type, list, list)])
      .outcome;
  const notChanged = "Couldn't change who “Groceries” is shared with.";
  expect(outcomeOf("shareList", "update")).toBe(notChanged);
  expect(outcomeOf("leaveList", "update")).toBe(notChanged);
  expect(outcomeOf("leaveList", "delete")).toBe("Couldn't leave “Groceries”.");
});

test("how far a conversation was read is never told", () => {
  const read = edited("threadReads", "update", {});
  expect(refusedEdit("syncThreadReads", [read], GONE)).toBeUndefined();
});

test("a long or many-lined name is cut, and a refusal with no reason still says what to do", () => {
  const long = told("syncTasks", [edited("tasks", "insert", { title: "x".repeat(1000) })], "");
  expect(refusalText([long])).toBe(`Couldn't add “${"x".repeat(60)}…”. Try again.`);
  const lines = edited("messages", "insert", { content: "First line\nSecond line" });
  expect(told("syncMessages", [lines]).name).toBe("“First line”");
});

test("several share one message, with the reason only where it's the same task's", () => {
  const twice = [renamed("Pack", "Pack bags"), renamed("Pack", "Pack cases")];
  expect(refusalText(twice)).toBe(`2 changes to “Pack” weren't saved. ${GONE}`);
  const many = ["Pack", "Water the plants", "Lock up", "Feed the cat"].map((t) => renamed(t, "x"));
  expect(refusalText(many.slice(0, 2))).toBe(
    "2 changes weren't saved: “Pack” and “Water the plants”.",
  );
  expect(refusalText(many)).toBe(
    "4 changes weren't saved: “Pack”, “Water the plants”, and 2 more.",
  );
});
