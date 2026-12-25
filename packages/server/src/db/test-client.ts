import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-sqlite";
import { migrate } from "./migrator";
import { relations } from "./schema";

const folder = mkdtempSync(join(tmpdir(), "ajot-test-"));
process.on("exit", () => rmSync(folder, { recursive: true, force: true }));

const connect = () => drizzle({ client: new DatabaseSync(join(folder, "test.db")), relations });

/**
 * Stands in for client.ts where a test needs a failed transaction to roll back:
 * `vi.mock("./client", () => import("./test-client"))`. Transactions have a connection of their
 * own, as on Turso, so a write inside one that goes through `db` is refused by its lock.
 */
export const db = connect();
await migrate(db, fileURLToPath(new URL("../../drizzle", import.meta.url)));

/** `writes` as a trigger names them, such as "INSERT ON sessions", all refused while `run` runs. */
export const refusing = async (writes: string[], run: () => Promise<unknown>) => {
  writes.forEach((write, i) =>
    db.run(
      sql.raw(`CREATE TRIGGER refuse_${i} BEFORE ${write}
        BEGIN SELECT RAISE(ABORT, 'refused by the test'); END`),
    ),
  );
  try {
    await run();
  } finally {
    writes.forEach((_, i) => db.run(sql.raw(`DROP TRIGGER refuse_${i}`)));
  }
};

const transactions = connect();
let last: Promise<unknown> = Promise.resolve();

const runWhole = async <T>(run: (tx: typeof transactions) => Promise<T>) => {
  transactions.run(sql`BEGIN IMMEDIATE`);
  try {
    const result = await run(transactions);
    transactions.run(sql`COMMIT`);
    return result;
  } catch (error) {
    transactions.run(sql`ROLLBACK`);
    throw error;
  }
};

// One after another, as BEGIN IMMEDIATE runs them
export const inTransaction = <T>(run: (tx: typeof transactions) => Promise<T>) => {
  const result = last.then(() => runWhole(run));
  last = result.catch(() => {});
  return result;
};
