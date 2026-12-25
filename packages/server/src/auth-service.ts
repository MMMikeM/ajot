import { randomBytes } from "node:crypto";
import { HTTPException } from "hono/http-exception";
import * as userRepo from "./db/user.repo";
import * as sessionRepo from "./db/session.repo";
import * as signupRepo from "./db/signup.repo";
import { hashPassword, verifyPassword } from "./password";

// Without an invite that works, a signup learns nothing about who's here: the invite is checked
// before the username, so only someone already invited finds out whether a name is taken
export const signup = async (
  username: string,
  password: string,
  name: string,
  inviteToken?: string,
) => {
  // Asked first so a signup with no way in costs no hash; `create` asks again, and decides
  await signupRepo.admit(inviteToken);
  const passwordHash = await hashPassword(password);
  const { user, token, invitedBy, contacts } = await signupRepo.create(
    { username: username.toLowerCase(), passwordHash, name },
    inviteToken,
  );
  return {
    session: { userId: user.id, token, name: user.name, username: user.username },
    invitedBy,
    contacts,
  };
};

const WRONG_PASSWORD = "Wrong username or password.";

// Checked against when there's no such user, so a wrong username takes as long as a wrong password.
// Worked out at startup, as a first login working it out would take two hashes' time.
let unknownUserHash: Promise<string> | undefined;

const hashForUnknownUsers = () =>
  (unknownUserHash ??= hashPassword(randomBytes(32).toString("hex")).catch((err: unknown) => {
    unknownUserHash = undefined;
    throw err;
  }));

hashForUnknownUsers().catch((err: unknown) =>
  console.error("[login] couldn't hash for unknown usernames; trying again at the next:", err),
);

export const login = async (username: string, password: string) => {
  const user = await userRepo.findWithPassword(username.toLowerCase());
  if (!user) {
    await verifyPassword(await hashForUnknownUsers(), password);
    throw new HTTPException(401, { message: WRONG_PASSWORD });
  }
  if (!(await verifyPassword(user.passwordHash, password)))
    throw new HTTPException(401, { message: WRONG_PASSWORD });

  const token = await sessionRepo.insert(user.id);
  return { userId: user.id, token, name: user.name, username: user.username };
};
