import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { now } from "@newtab-todo/shared/iso";
import { db, inTransaction, type Transaction } from "./client";
import { contacts, inviteTokens, removedContacts } from "./schema";
import {
  BadRequestError,
  GoneError,
  InsertFailedError,
  INVITE_GONE,
  NotFoundError,
} from "./errors";

export const create = async (createdByUserId: string, expiresAt: string) => {
  const id = createId();
  const [row] = await db
    .insert(inviteTokens)
    .values({ id, createdByUserId, expiresAt })
    .returning();
  if (!row) throw new InsertFailedError("invite token");
  return row;
};

const usable = (token: string) =>
  ({ id: token, usedAt: { isNull: true }, expiresAt: { gt: now() } }) as const;

export const findUsable = async (token: string) =>
  db.query.inviteTokens.findFirst({ where: usable(token) });

/**
 * An unknown, used or expired invite is the same NotFoundError, without the token, which is the
 * link's secret.
 */
export const findInviterName = async (token: string) => {
  const invite = await db.query.inviteTokens.findFirst({
    columns: {},
    where: usable(token),
    with: { createdByUser: { columns: { name: true } } },
  });
  if (!invite) throw new NotFoundError("invite");
  return invite.createdByUser.name;
};

// Marks the invite used in one statement, so two signups or accepts racing on the same link can't
// both pass. consume() records who used it once their account exists. In the caller's transaction,
// so a signup or accept that fails, or a server that stops halfway, puts the invite back.
export const claim = async (token: string, tx: Transaction) => {
  const rows = await tx
    .update(inviteTokens)
    .set({ usedAt: now() })
    .where(
      and(
        eq(inviteTokens.id, token),
        isNull(inviteTokens.usedAt),
        gt(inviteTokens.expiresAt, now()),
      ),
    )
    .returning();
  return rows.at(0);
};

type InviteToken = NonNullable<Awaited<ReturnType<typeof claim>>>;

const removedBy = (userId: string, otherId: string) =>
  and(
    eq(removedContacts.userId, userId),
    sql`exists (select 1 from json_each(${removedContacts.contacts})
      where json_extract(value, '$.contactUserId') = ${otherId})`,
  );

/**
 * The caller passes an invite it claimed; this doesn't check it again. Being contacts again drops
 * the Undo of either one's removal of the other, which would put back lists they shared then.
 */
export const consume = async (tx: Transaction, invite: InviteToken, usedByUserId: string) => {
  const inviterId = invite.createdByUserId;
  await tx
    .update(inviteTokens)
    .set({ usedAt: now(), usedByUserId })
    .where(eq(inviteTokens.id, invite.id));
  await tx
    .delete(removedContacts)
    .where(or(removedBy(inviterId, usedByUserId), removedBy(usedByUserId, inviterId)));

  return tx
    .insert(contacts)
    .values([
      { id: createId(), userId: inviterId, contactUserId: usedByUserId },
      { id: createId(), userId: usedByUserId, contactUserId: inviterId },
    ])
    .onConflictDoNothing()
    .returning();
};

export const accept = async (token: string, userId: string) =>
  inTransaction(async (tx) => {
    const invite = await claim(token, tx);
    if (!invite) throw new GoneError(INVITE_GONE);
    if (invite.createdByUserId === userId)
      throw new BadRequestError("That's your own invite. Send it to someone else.");
    return { inviterId: invite.createdByUserId, added: await consume(tx, invite, userId) };
  });
