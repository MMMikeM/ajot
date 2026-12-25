import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { login, signup } from "../auth-service";
import { hashPassword } from "../password";
import { db } from "./client";
import * as inviteTokenRepo from "./invite-token.repo";
import { users } from "./schema";
import { refusing } from "./test-client";

vi.mock("./client", () => import("./test-client"));
vi.mock("../password", { spy: true });

const PASSWORD = "long enough";

const addAlice = () =>
  db.insert(users).values({ id: "alice", name: "Alice", username: "alice", passwordHash: "x" });

beforeEach(async () => {
  // Every other table cascades from users
  await db.delete(users);
});

describe("signing up with an invite", () => {
  let invite: string;
  beforeEach(async () => {
    await addAlice();
    invite = (await inviteTokenRepo.create("alice", "9999-01-01T00:00:00.000Z")).id;
  });

  test.each(["users", "categories", "contacts", "sessions"])(
    "that stops as it writes %s leaves nothing behind, and works when tried again",
    async (table) => {
      // Refusing to put the invite back too, as a server that died there never would
      await refusing(
        [`INSERT ON ${table}`, "UPDATE ON invite_tokens WHEN NEW.used_at IS NULL"],
        () => expect(signup("bob", PASSWORD, "Bob", invite)).rejects.toThrow(),
      );
      expect(await db.query.users.findMany({ columns: { id: true } })).toEqual([{ id: "alice" }]);

      const { session, contacts, invitedBy } = await signup("bob", PASSWORD, "Bob", invite);

      expect(invitedBy).toBe("alice");
      expect(contacts).toHaveLength(2);
      expect(await db.query.categories.findMany()).toMatchObject([
        { name: "Personal", userId: session.userId },
      ]);
      expect(await login("bob", PASSWORD)).toMatchObject({ userId: session.userId });
    },
  );

  test("under a username that's taken says so, and leaves the invite to try another", async () => {
    await expect(signup("Alice", PASSWORD, "Al", invite)).rejects.toMatchObject({ status: 409 });
    expect(await signup("al", PASSWORD, "Al", invite)).toMatchObject({ invitedBy: "alice" });
  });
});

test.each([undefined, "dead-invite"])(
  "signing up with %s for an invite is refused the same for any username, at the cost of no hash",
  async (invite) => {
    await addAlice();
    vi.mocked(hashPassword).mockClear();
    const refusalOf = (username: string) =>
      signup(username, PASSWORD, "Al", invite).catch((err: unknown) => err);

    const taken = await refusalOf("alice");

    expect(taken).toMatchObject({ status: 403 });
    expect(await refusalOf("nobody")).toEqual(taken);
    expect(hashPassword).not.toHaveBeenCalled();
  },
);

test("of two people signing up to an empty server at once, only one gets in without an invite", async () => {
  const outcomes = await Promise.allSettled([
    signup("alice", PASSWORD, "Alice"),
    signup("bob", PASSWORD, "Bob"),
  ]);

  expect(outcomes.find((outcome) => outcome.status === "rejected")).toMatchObject({
    reason: { status: 403 },
  });
  expect(await db.query.users.findMany()).toHaveLength(1);
});
