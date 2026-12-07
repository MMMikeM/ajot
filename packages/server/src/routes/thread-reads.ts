import { z } from "@hono/zod-openapi";
import * as threadReadRepo from "../db/thread-read.repo";
import { authed, authedRoute } from "../middleware";
import { broadcast } from "../broadcast";
import { jsonBody } from "./crud";
import { requireTask } from "./task-users";

export const threadReadRoutes = authed()
  .openapi(
    authedRoute({
      method: "get",
      path: "/",
      responses: { 200: z.array(threadReadRepo.responseSchema) },
    }),
    async (c) => c.json(await threadReadRepo.list(c.get("userId")), 200),
  )
  .openapi(
    authedRoute({
      method: "put",
      path: "/",
      request: jsonBody(threadReadRepo.writeSchema),
      responses: { 200: threadReadRepo.responseSchema, 404: true },
    }),
    async (c) => {
      const { taskId, readAt } = c.req.valid("json");
      const userId = c.get("userId");
      await requireTask(taskId, userId, "see");
      const read = await threadReadRepo.advance(userId, taskId, readAt);
      broadcast(c, "threadReads", "insert", read, [userId]);
      return c.json(read, 200);
    },
  );
