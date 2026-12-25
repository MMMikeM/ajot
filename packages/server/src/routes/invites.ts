import { z } from "@hono/zod-openapi";
import { hoursFromNow } from "@newtab-todo/shared/iso";
import * as inviteTokenRepo from "../db/invite-token.repo";
import { getUserName, sendNotification } from "../notify";
import { sendContactChanges } from "./contact-changes";
import { authed, authedRoute } from "../middleware";
import { okSchema } from "./openapi-schemas";
import { okBody } from "./crud";

const inviteResponseSchema = z.object({
  token: z.string(),
  expiresAt: z.string(),
});

export const inviteRoutes = authed()
  .openapi(
    authedRoute({
      method: "post",
      path: "/",
      responses: { 200: inviteResponseSchema },
    }),
    async (c) => {
      const userId = c.get("userId");
      const expiresAt = hoursFromNow(7 * 24);
      const invite = await inviteTokenRepo.create(userId, expiresAt);
      return c.json({ token: invite.id, expiresAt: invite.expiresAt }, 200);
    },
  )
  .openapi(
    authedRoute({
      method: "post",
      path: "/:token/accept",
      responses: { 200: okSchema, 400: true, 410: "Token expired or already used" },
    }),
    async (c) => {
      const { token } = c.req.param();
      const userId = c.get("userId");

      const { inviterId, added } = await inviteTokenRepo.accept(token, userId);
      const [contactName] = await Promise.all([
        getUserName(userId),
        sendContactChanges(c, { addedIds: added.map((row) => row.id) }),
      ]);
      sendNotification(inviterId, { type: "contact-accepted", contactName });

      return c.json(okBody, 200);
    },
  );
