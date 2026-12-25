import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { db } from "./client";
import * as contactRepo from "./contact.repo";
import { NotFoundError } from "./errors";
import * as inviteTokenRepo from "./invite-token.repo";
import { contacts, inviteTokens, removedContacts, users } from "./schema";
import { refusing } from "./test-client";

vi.mock("./client", () => import("./test-client"));

const LATER = "9999-01-01T00:00:00.000Z";
const people = ["alice", "bob", "carol"];
const contactRow = (userId: string, contactUserId: string) => ({
  id: `${userId}-${contactUserId}`,
  userId,
  contactUserId,
  createdAt: "then",
});
const removal = (userId: string, otherId: string) => ({
  id: `${userId}-${otherId}`,
  userId,
  contacts: [contactRow(userId, otherId), contactRow(otherId, userId)],
  collaborators: [],
});
const recordIds = async () =>
  (await db.query.removedContacts.findMany({ columns: { id: true } })).map((r) => r.id).sort();

beforeEach(async () => {
  await db.delete(removedContacts);
  await db.delete(contacts);
  await db.delete(inviteTokens);
  await db.delete(users);
  await db
    .insert(users)
    .values(people.map((id) => ({ id, name: id, username: id, passwordHash: "x" })));
});

describe("accepting an invite from someone removed as a contact", () => {
  const acceptAlicesInvite = async (userId: string) => {
    const invite = await inviteTokenRepo.create("alice", LATER);
    return (await inviteTokenRepo.accept(invite.id, userId)).added;
  };

  test("drops the Undo of either one removing the other, and no one else's", async () => {
    await db
      .insert(removedContacts)
      .values([removal("alice", "bob"), removal("bob", "alice"), removal("alice", "carol")]);

    const added = await acceptAlicesInvite("bob");

    expect(added).toHaveLength(2);
    expect(await recordIds()).toEqual(["alice-carol"]);
  });

  test("leaves a late Undo of the removal nothing to put back", async () => {
    await db.insert(removedContacts).values(removal("alice", "bob"));
    await acceptAlicesInvite("bob");

    await expect(contactRepo.restore("alice-bob", "alice")).rejects.toThrow(NotFoundError);
    const alices = await db.query.contacts.findMany({ where: { userId: "alice" } });
    expect(alices).toHaveLength(1);
  });
});

describe("accepting an invite", () => {
  let invite: string;
  beforeEach(async () => {
    invite = (await inviteTokenRepo.create("alice", LATER)).id;
  });

  test("gives it to one person only, and tells another at the same time it's gone", async () => {
    const outcomes = await Promise.allSettled(
      ["bob", "carol"].map((userId) => inviteTokenRepo.accept(invite, userId)),
    );
    expect(outcomes.find((outcome) => outcome.status === "rejected")).toMatchObject({
      reason: { status: 410 },
    });
    expect(await db.query.contacts.findMany({ where: { userId: "alice" } })).toHaveLength(1);
  });

  test("of your own is refused, and leaves it for someone else", async () => {
    await expect(inviteTokenRepo.accept(invite, "alice")).rejects.toMatchObject({ status: 400 });
    await expect(inviteTokenRepo.accept(invite, "bob")).resolves.toBeDefined();
  });

  test("leaves it to try again if that stops halfway", async () => {
    await refusing(["INSERT ON contacts"], () =>
      expect(inviteTokenRepo.accept(invite, "bob")).rejects.toThrow(),
    );
    expect((await inviteTokenRepo.accept(invite, "bob")).added).toHaveLength(2);
  });
});

describe("the inviter's name, before signing up", () => {
  test("is read from a usable invite", async () => {
    const invite = await inviteTokenRepo.create("alice", LATER);
    expect(await inviteTokenRepo.findInviterName(invite.id)).toBe("alice");
  });

  test("is the same NotFoundError for an unknown, used or expired invite, without the token", async () => {
    const used = await inviteTokenRepo.create("alice", LATER);
    await inviteTokenRepo.accept(used.id, "bob");
    const expired = await inviteTokenRepo.create("alice", "2000-01-01T00:00:00.000Z");

    for (const token of ["unknown-token", used.id, expired.id]) {
      const refusal = inviteTokenRepo.findInviterName(token);
      await expect(refusal).rejects.toThrow(NotFoundError);
      await refusal.catch((err: NotFoundError) => {
        expect(err.status).toBe(404);
        expect(`${err.message} ${err.detail}`).not.toContain(token);
      });
    }
  });
});

describe("who can be shared with", () => {
  test("is one of the sharer's own contacts, and no one else's", async () => {
    await db.insert(contacts).values([contactRow("alice", "bob"), contactRow("bob", "carol")]);

    expect(await contactRepo.findContactUser("alice", "bob")).toMatchObject({ id: "bob" });
    expect(await contactRepo.findContactUser("alice", "carol")).toBeUndefined();
    expect(await contactRepo.findContactUser("alice", "nobody")).toBeUndefined();
  });
});
