import { and, eq, inArray, isNull, lte, ne, sql, type SQL } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { db, type DbOrTransaction } from "./client";
import { notificationQueue, tasks, users } from "./schema";

/**
 * Sets each task's unsent reminder to the due date the task holds as this runs, so two edits at
 * once leave it on the date the task ends up with.
 */
export const scheduleReminders = (taskIds: string[], q: DbOrTransaction = db) =>
  upsertReminders(taskIds, sql``, q);

/** Unless the task has had one: a create retried after its reminder went out would send it again. */
export const scheduleFirstReminder = (taskId: string, q: DbOrTransaction) =>
  upsertReminders(
    [taskId],
    sql`AND NOT EXISTS (SELECT 1 FROM ${notificationQueue}
      WHERE task_id = ${taskId} AND type = 'reminder-due')`,
    q,
  );

const upsertReminders = async (taskIds: string[], unless: SQL, q: DbOrTransaction) => {
  if (taskIds.length === 0) return;
  const rows = sql.join(
    taskIds.map((taskId) => sql`(${createId()}, ${taskId})`),
    sql`, `,
  );
  await q.run(sql`INSERT INTO ${notificationQueue} (id, user_id, type, task_id, scheduled_for)
    SELECT column1, ${tasks.userId}, 'reminder-due', ${tasks.id}, ${tasks.dueDate}
    FROM (VALUES ${rows}) JOIN ${tasks} ON ${tasks.id} = column2
    WHERE ${tasks.dueDate} IS NOT NULL ${unless}
    ON CONFLICT (task_id) WHERE type = 'reminder-due' AND sent_at IS NULL
    DO UPDATE SET scheduled_for = excluded.scheduled_for`);
};

export const cancelReminders = async (taskIds: string[], q: DbOrTransaction = db) => {
  if (taskIds.length === 0) return;
  await q.delete(notificationQueue).where(
    and(
      inArray(notificationQueue.taskId, taskIds),
      eq(notificationQueue.type, "reminder-due"),
      isNull(notificationQueue.sentAt),
      sql`(SELECT ${tasks.dueDate} FROM ${tasks}
          WHERE ${tasks.id} = ${notificationQueue.taskId}) IS NULL`,
    ),
  );
};

type RemindedTask = Pick<typeof tasks.$inferSelect, "id" | "title" | "dueDate">;

/**
 * Runs at the same time each mark a reminder only once, so only one sends it. The same statement
 * reads its task: if that failed on its own, the reminder would stay marked and never be sent. One
 * whose task is done or deleted is marked, but not returned.
 */
export const claimDueReminders = async (at: string) => {
  const taskStillToDo = db
    .select({
      task: sql`json_object('id', ${tasks.id}, 'title', ${tasks.title}, 'dueDate', ${tasks.dueDate})`,
    })
    .from(tasks)
    .where(
      and(
        eq(tasks.id, notificationQueue.taskId),
        ne(tasks.status, "done"),
        isNull(tasks.deletedAt),
      ),
    );
  const claimed = await db
    .update(notificationQueue)
    .set({ sentAt: at })
    .where(
      and(
        eq(notificationQueue.type, "reminder-due"),
        isNull(notificationQueue.sentAt),
        lte(notificationQueue.scheduledFor, at),
      ),
    )
    .returning({
      id: notificationQueue.id,
      userId: notificationQueue.userId,
      task: sql<string | null>`(${taskStillToDo})`,
    });
  return claimed.flatMap(({ id, userId, task }) =>
    task ? [{ id, userId, task: JSON.parse(task) as RemindedTask }] : [],
  );
};

/** One whose task has a new reminder since stays marked: the new one is its unsent reminder now. */
export const releaseReminders = async (ids: string[], at: string) => {
  if (ids.length === 0) return;
  await db.run(sql`UPDATE OR IGNORE ${notificationQueue} SET sent_at = NULL
    WHERE ${inArray(notificationQueue.id, ids)} AND ${eq(notificationQueue.sentAt, at)}`);
};

/**
 * Records a digest for `day` for each of these users who has none that day. Runs at the same time
 * record each user's only once. A user deleted since they were read is passed over. One statement
 * however many there are, so none is marked by a claim that fails, and as JSON it can't reach
 * SQLite's limit on bound values.
 */
export const claimDigests = async (userIds: string[], day: string, at: string) => {
  if (userIds.length === 0) return [];
  const rows = JSON.stringify(userIds.map((userId) => ({ id: createId(), userId })));
  return db.all<{ id: string; userId: string }>(sql`INSERT INTO ${notificationQueue}
      (id, user_id, type, scheduled_for, sent_at)
    SELECT value ->> 'id', value ->> 'userId', 'overdue-digest', ${day}, ${at}
    FROM json_each(${rows})
    WHERE value ->> 'userId' IN (SELECT id FROM ${users})
    ON CONFLICT DO NOTHING
    RETURNING id, user_id AS "userId"`);
};

export const releaseDigests = async (ids: string[]) => {
  if (ids.length === 0) return;
  await db.delete(notificationQueue).where(inArray(notificationQueue.id, ids));
};
