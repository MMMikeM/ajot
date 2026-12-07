import { sql } from "drizzle-orm";
import { z } from "@hono/zod-openapi";
import { isoDatetime } from "@newtab-todo/shared/iso-schema";
import { db } from "./client";
import { threadReads } from "./schema";
import { InsertFailedError } from "./errors";
import { limitedId } from "./field-limits";
import { notAfterNow } from "./stamps";

// Each person has one per task, so it's sent under its task's id
export const responseSchema = z.object({ id: z.string(), readAt: z.string() });

export const writeSchema = z
  .object({ taskId: limitedId(z.string()), readAt: isoDatetime })
  .strict();

export type ThreadRead = z.infer<typeof responseSchema>;

const asSent = ({ taskId, readAt }: { taskId: string; readAt: string }): ThreadRead => ({
  id: taskId,
  readAt,
});

export const list = async (userId: string) =>
  (
    await db.query.threadReads.findMany({
      where: { userId, task: { deletedAt: { isNull: true } } },
      columns: { taskId: true, readAt: true },
    })
  ).map(asSent);

/** Only ever forward: a device that saw less, or sends late, can't make a message unread again. */
export const advance = async (userId: string, taskId: string, readAt: string) => {
  const [row] = await db
    .insert(threadReads)
    .values({ userId, taskId, readAt: notAfterNow(readAt) })
    .onConflictDoUpdate({
      target: [threadReads.userId, threadReads.taskId],
      set: { readAt: sql`max(${threadReads.readAt}, excluded.read_at)` },
    })
    .returning({ taskId: threadReads.taskId, readAt: threadReads.readAt });
  if (!row) throw new InsertFailedError("thread read");
  return asSent(row);
};
