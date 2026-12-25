import { createId } from "@paralleldrive/cuid2";
import { now } from "@newtab-todo/shared/iso";
import { db, inTransaction, type Transaction } from "./client";
import * as categoryRepo from "./category.repo";
import { ConflictError, ForbiddenError, INVITE_GONE } from "./errors";
import * as inviteTokenRepo from "./invite-token.repo";
import * as sessionRepo from "./session.repo";
import * as userRepo from "./user.repo";

/**
 * A server's first account signs up freely; everyone after needs an invite from someone on it.
 * Given a transaction, it claims the invite.
 */
export const admit = async (inviteToken: string | undefined, tx?: Transaction) => {
  if (inviteToken) {
    const invite = await (tx
      ? inviteTokenRepo.claim(inviteToken, tx)
      : inviteTokenRepo.findUsable(inviteToken));
    if (!invite) throw new ForbiddenError(INVITE_GONE);
    return invite;
  }
  if ((await userRepo.count(tx ?? db)) > 0) {
    throw new ForbiddenError(
      "Signing up needs an invite link. Ask someone on this server for one.",
    );
  }
  return undefined;
};

/**
 * All of a signup's writes, whole or not at all: half of one leaves the username taken and the
 * invite used, so trying again can't finish it. The transaction's lock also keeps two people from
 * both being the server's first.
 */
export const create = async (
  account: Pick<userRepo.Insert, "username" | "passwordHash" | "name">,
  inviteToken?: string,
) =>
  inTransaction(async (tx) => {
    const invite = await admit(inviteToken, tx);
    if (await userRepo.exists(account.username, tx))
      throw new ConflictError("That username is taken. Try another.");

    const ts = now();
    const stamps = { createdAt: ts, updatedAt: ts };
    const user = await userRepo.insert({ id: createId(), ...account, ...stamps }, tx);
    await categoryRepo.insert(
      {
        id: createId(),
        userId: user.id,
        name: "Personal",
        color: "oklch(0.60 0.18 118)",
        ...stamps,
      },
      tx,
    );
    const contacts = invite ? await inviteTokenRepo.consume(tx, invite, user.id) : [];
    const token = await sessionRepo.insert(user.id, tx);
    return { user, token, invitedBy: invite?.createdByUserId ?? null, contacts };
  });
