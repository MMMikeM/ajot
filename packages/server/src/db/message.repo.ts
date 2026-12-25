import { and, eq, getColumns, inArray, lte } from "drizzle-orm";
import type { z } from "@hono/zod-openapi";
import { createInsertSchema, createSelectSchema, createUpdateSchema } from "drizzle-orm/zod";
import { isoDatetime } from "@newtab-todo/shared/iso-schema";
import { MAX_TEXT } from "@newtab-todo/shared/field-limits";
import { db } from "./client";
import { messages, taskAccess } from "./schema";
import { IdTakenError, NotFoundError, StaleUpdateError } from "./errors";
import { limited, limitedId } from "./field-limits";
import { notAfterNow, stampsNotAfterNow } from "./stamps";
import * as userRepo from "./user.repo";

export type Insert = typeof messages.$inferInsert;

const { onTopLevel: _onTopLevel, ...sentColumns } = getColumns(messages);
const unsent = { onTopLevel: false } as const;
const withWriter = { user: { columns: userRepo.nameColumns } } as const;

export const responseSchema = createSelectSchema(messages)
  .omit({ onTopLevel: true })
  .extend({ user: userRepo.nameSchema });

const content = (schema: z.ZodString) =>
  limited(
    "A message",
    MAX_TEXT,
  )(schema).refine((text) => text.trim() !== "", "A message needs some words in it.");

// The writer is whoever is signed in, never what the body says
export const insertSchema = createInsertSchema(messages, {
  id: limitedId,
  taskId: limitedId,
  content,
  createdAt: isoDatetime,
  updatedAt: isoDatetime,
})
  .pick({ id: true, taskId: true, content: true, createdAt: true, updatedAt: true })
  .required({ id: true, createdAt: true, updatedAt: true })
  .strict();

export const updateSchema = createUpdateSchema(messages, {
  content,
  updatedAt: isoDatetime,
  editedAt: isoDatetime,
})
  .pick({ id: true, updatedAt: true, content: true, editedAt: true })
  .required({ id: true, updatedAt: true })
  .strict();

/** Everyone who can see a live task reads its conversation. */
const visibleTo = (userId: string) =>
  db.query.messages.findMany({
    where: {
      task: { deletedAt: { isNull: true } },
      RAW: (row) =>
        inArray(
          row.taskId,
          db
            .select({ id: taskAccess.taskId })
            .from(taskAccess)
            .where(eq(taskAccess.userId, userId)),
        ),
    },
    columns: unsent,
    with: withWriter,
    orderBy: { createdAt: "asc" },
  });

export const list = async (userId: string) => visibleTo(userId);

export type Message = Awaited<ReturnType<typeof list>>[number];

export const ofTasks = async (taskIds: string[]) =>
  taskIds.length === 0
    ? []
    : db.query.messages.findMany({
        where: { taskId: { in: taskIds } },
        columns: unsent,
        with: withWriter,
      });

export const findOwn = async (id: string, userId: string) =>
  db.query.messages.findFirst({ where: { id, userId }, columns: { taskId: true } });

// Both stamps are the device's, and the thread is ordered by when each was written: a clock
// running fast would otherwise keep its message below every later one
export const insert = async (data: Insert) => {
  const [added] = await db
    .insert(messages)
    .values(stampsNotAfterNow(data, ["createdAt", "updatedAt"]))
    .onConflictDoNothing({ target: messages.id })
    .returning(sentColumns);
  if (added) return { row: added, fresh: true };
  // A retry after a lost response gets its message back; someone else's id is refused
  const kept = await db.query.messages.findFirst({
    where: { id: data.id, userId: data.userId },
    columns: unsent,
  });
  if (!kept) throw new IdTakenError("message", data.id);
  return { row: kept, fresh: false };
};

// Someone else's message reads as missing, as with a stale write, so its id can't be probed
export const update = async (
  id: string,
  userId: string,
  updatedAt: string,
  fields: Partial<Insert>,
) => {
  const at = notAfterNow(updatedAt);
  const [row] = await db
    .update(messages)
    .set({ ...fields, editedAt: fields.editedAt && notAfterNow(fields.editedAt), updatedAt: at })
    .where(and(eq(messages.id, id), eq(messages.userId, userId), lte(messages.updatedAt, at)))
    .returning(sentColumns);
  if (!row) throw new StaleUpdateError("message", id);
  return row;
};

export const remove = async (id: string, userId: string) => {
  const [row] = await db
    .delete(messages)
    .where(and(eq(messages.id, id), eq(messages.userId, userId)))
    .returning(sentColumns);
  if (!row) throw new NotFoundError("message", id);
  return row;
};
