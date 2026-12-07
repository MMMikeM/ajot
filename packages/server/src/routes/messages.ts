import { z } from "@hono/zod-openapi";
import * as messageRepo from "../db/message.repo";
import * as taskRepo from "../db/task.repo";
import * as userRepo from "../db/user.repo";
import { authed, authedRoute } from "../middleware";
import { broadcast } from "../broadcast";
import { sendNotification } from "../notify";
import { mayNotifyOfEdit } from "../rate-limit";
import { cutShort, MAX_CHANGED_NAME, MAX_SAID_TEXT } from "@newtab-todo/shared/push-payload";
import { jsonBody } from "./crud";
import { idBody } from "../db/field-limits";
import { audienceFrom, requireTask } from "./task-users";

const writer = async (userId: string) => ({
  id: userId,
  name: (await userRepo.findName(userId)) ?? "Someone",
});

/**
 * Everyone who can see the live task, and the writer's own devices even after they've lost it. A
 * deleted task's audience hears nothing until Undo brings it back with its conversation.
 */
const toldOf = async (taskId: string, userId: string) => {
  const { access } = await taskRepo.findWithAccess(taskId);
  return [...new Set([...audienceFrom(access), userId])];
};

export const messageRoutes = authed()
  .openapi(
    authedRoute({
      method: "get",
      path: "/",
      responses: { 200: z.array(messageRepo.responseSchema) },
    }),
    async (c) => c.json(await messageRepo.list(c.get("userId")), 200),
  )
  .openapi(
    authedRoute({
      method: "post",
      path: "/",
      request: jsonBody(messageRepo.insertSchema),
      responses: { 200: messageRepo.responseSchema, 404: true, 409: true },
    }),
    async (c) => {
      const data = c.req.valid("json");
      const userId = c.get("userId");
      const [found, user] = await Promise.all([
        requireTask(data.taskId, userId, "see", { deleted: true }).catch(async (refusal) => {
          // A retry after a lost response gets its message back, even if the task was unshared
          if (await messageRepo.findOwn(data.id, userId)) return undefined;
          throw refusal;
        }),
        writer(userId),
      ]);
      const { row, fresh } = await messageRepo.insert({ ...data, userId });
      const result = { ...row, user };
      // A retry's message was told of when it was first written
      if (!fresh || !found || found.task.deletedAt) return c.json(result, 200);
      broadcast(c, "messages", "insert", result, found.audience);
      const readers = found.audience.filter((reader) => reader !== userId);
      if (readers.length > 0 && mayNotifyOfEdit(userId))
        for (const reader of readers)
          sendNotification(reader, {
            type: "message",
            taskId: row.taskId,
            taskTitle: cutShort(found.task.title, MAX_CHANGED_NAME),
            said: [{ by: user.name, text: cutShort(row.content, MAX_SAID_TEXT) }],
          });
      return c.json(result, 200);
    },
  )
  .openapi(
    authedRoute({
      method: "put",
      path: "/",
      request: jsonBody(messageRepo.updateSchema),
      responses: { 200: messageRepo.responseSchema, 409: true },
    }),
    async (c) => {
      const { id, updatedAt, ...fields } = c.req.valid("json");
      const userId = c.get("userId");
      const [row, user] = await Promise.all([
        messageRepo.update(id, userId, updatedAt, fields),
        writer(userId),
      ]);
      const result = { ...row, user };
      broadcast(c, "messages", "update", result, await toldOf(row.taskId, userId));
      return c.json(result, 200);
    },
  )
  .openapi(
    authedRoute({
      method: "delete",
      path: "/",
      request: jsonBody(idBody),
      responses: { 200: messageRepo.responseSchema, 404: true },
    }),
    async (c) => {
      const userId = c.get("userId");
      const [row, user] = await Promise.all([
        messageRepo.remove(c.req.valid("json").id, userId),
        writer(userId),
      ]);
      broadcast(c, "messages", "delete", { id: row.id }, await toldOf(row.taskId, userId));
      return c.json({ ...row, user }, 200);
    },
  );
