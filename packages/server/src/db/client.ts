import { drizzle } from "drizzle-orm/tursodatabase-serverless";
import { relations } from "./schema";
import { PooledConnection } from "./connection";

const config = {
  url: process.env.TURSO_DATABASE_URL!,
  authToken: process.env.TURSO_AUTH_TOKEN,
  defaultQueryTimeout: 30_000,
};

export const db = drizzle({ client: new PooledConnection(config, { readers: 3 }), relations });

type Db = typeof db;
export type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbOrTransaction = Db | Transaction;

// A seam for the tests, whose node:sqlite transactions can't wait for an async function
export const inTransaction = <T>(run: (tx: Transaction) => Promise<T>) => db.transaction(run);
