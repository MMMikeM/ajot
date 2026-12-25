import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { db, inTransaction } from "./client";
import { users } from "./schema";

vi.hoisted(() => {
  process.env.TURSO_DATABASE_URL = "http://turso.test";
});

type Body = {
  baton: string | null;
  requests?: { type: string; sql?: string }[];
  batch?: { steps: { stmt: { sql: string } }[] };
};

let sent: { session: string; asks: string }[];
let sessions = 0;
let failure: (() => Response) | undefined;

const lines = (...entries: object[]) => entries.map((entry) => JSON.stringify(entry)).join("\n");

/** Turso's HTTP protocol, as far as the driver needs it to run a statement that returns no rows. */
const turso = async (_url: string, { body }: { body: string }) => {
  const { baton, requests, batch }: Body = JSON.parse(body);
  const session = baton ?? `session ${++sessions}`;
  const [first] = requests ?? [];
  const asks = batch?.steps[0]?.stmt.sql ?? `${first?.type} ${first?.sql ?? ""}`;
  sent.push({ session, asks: asks.split(" ").slice(0, 3).join(" ").trim() });
  const fail = failure;
  failure = undefined;
  if (fail) return fail();
  return batch
    ? new Response(
        lines(
          { baton: session },
          { type: "step_begin", step: 0, cols: [] },
          { type: "step_end", affected_row_count: 0 },
        ),
      )
    : Response.json({ baton: session, results: [{ type: "ok" }] });
};

const asked = () => sent.map(({ asks }) => asks);
const read = () => db.query.users.findFirst({ columns: { id: true } });
const write = () =>
  db.insert(users).values({ id: "a", name: "A", username: "a", passwordHash: "" }).returning();

const droppedSocket = () => {
  throw new TypeError("fetch failed");
};
const expiredSession = () => Response.json({ message: "The stream has expired" }, { status: 400 });

beforeEach(() => {
  sent = [];
  vi.stubGlobal("fetch", turso);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("a transaction locks at BEGIN and sends each statement once, all on its own session", async () => {
  await read();
  const [reader] = sent.splice(0);

  await inTransaction(async (tx) => {
    await tx.query.users.findFirst({ columns: { id: true } });
    await tx.update(users).set({ name: "B" }).returning();
  });

  expect(asked()).toEqual([
    "sequence BEGIN IMMEDIATE",
    'select "d0"."id" as',
    'update "users" set',
    "sequence COMMIT",
    "close",
  ]);
  expect(new Set(sent.map(({ session }) => session)).size).toBe(1);
  expect(sent[0]!.session).not.toBe(reader!.session);
});

test("a read that fails in transit is sent again, but a write isn't", async () => {
  failure = droppedSocket;
  await read();
  expect(sent).toHaveLength(2);

  sent = [];
  failure = droppedSocket;
  await expect(write()).rejects.toThrow();
  expect(sent).toHaveLength(1);
});

test("a write refused because its session expired is sent again on a new one", async () => {
  await write();
  const [before] = sent.splice(0);

  failure = expiredSession;
  await write();

  expect(sent).toHaveLength(2);
  expect(sent[0]!.session).toBe(before!.session);
  expect(sent[1]!.session).not.toBe(before!.session);
});
