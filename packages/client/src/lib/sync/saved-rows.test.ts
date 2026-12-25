import type { PushRows } from "@newtab-todo/shared/push-payload";
import { expect, test } from "vite-plus/test";
import { applyRows } from "~/lib/sync/saved-rows";

type Event = PushRows["events"][number];

const at = (minute: number) => `2026-12-01T10:0${minute}:00.000Z`;
const PASSPORT = { id: "t1", title: "Renew passport", status: "todo", updatedAt: at(1) };
const MILK = { id: "t2", title: "Buy milk", status: "todo", updatedAt: at(1) };

const event = (action: Event["action"], data: object, model: Event["model"] = "tasks") =>
  ({ model, action, data }) as Event;

const tasksAfter = (events: Event[], tasks: object[] = [PASSPORT, MILK]) =>
  applyRows(new Map<string, unknown>([["tasks", tasks]]), events).get("tasks");

test("a new row joins the list, and one sent twice is there once", () => {
  const eggs = { id: "t3", title: "Eggs", updatedAt: at(2) };
  expect(tasksAfter([event("insert", eggs), event("insert", eggs)])).toEqual([
    PASSPORT,
    MILK,
    eggs,
  ]);
});

test("an update changes only the fields it carries", () => {
  const done = { id: "t1", status: "done", updatedAt: at(2) };
  expect(tasksAfter([event("update", done)])).toEqual([{ ...PASSPORT, ...done }, MILK]);
});

test("a push older than the row saved leaves it as it is", () => {
  const older = { id: "t1", title: "Passport", updatedAt: at(0) };
  expect(tasksAfter([event("update", older), event("insert", older)])).toEqual([PASSPORT, MILK]);
});

test("a row this device doesn't have isn't made from an update's few fields", () => {
  expect(tasksAfter([event("update", { id: "t9", status: "done", updatedAt: at(2) })])).toEqual([
    PASSPORT,
    MILK,
  ]);
});

test("a push's changes to one list apply in the order they were made", () => {
  const eggs = { id: "t3", title: "Eggs", updatedAt: at(2) };
  const events = [
    event("insert", eggs),
    event("delete", { id: "t1" }),
    event("update", { id: "t3", title: "Six eggs", updatedAt: at(3) }),
    event("delete", { id: "never-here" }),
  ];
  expect(tasksAfter(events)).toEqual([MILK, { ...eggs, title: "Six eggs", updatedAt: at(3) }]);
});

// Saved, it would pass for the whole list offline
test("a list never saved isn't started from one row", () => {
  const note = event("insert", { id: "n1", updatedAt: at(2) }, "notes");
  const changed = applyRows(new Map<string, unknown>([["tasks", [PASSPORT]]]), [
    note,
    event("delete", { id: "t1" }),
  ]);
  expect([...changed]).toEqual([["tasks", []]]);
});
