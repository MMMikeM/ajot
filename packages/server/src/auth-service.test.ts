import { beforeEach, expect, test, vi } from "vite-plus/test";
import * as userRepo from "./db/user.repo";
import { login } from "./auth-service";
import { hashPassword, verifyPassword } from "./password";

vi.mock("./db/user.repo", () => ({ findWithPassword: vi.fn() }));
vi.mock("./db/session.repo", () => ({ insert: vi.fn(async () => "token") }));
vi.mock("./db/signup.repo", () => ({}));
vi.mock("./password", () => ({
  hashPassword: vi.fn(async () => "a hash"),
  verifyPassword: vi.fn(async () => false),
}));

const hashesBeforeAnyLogin = vi.mocked(hashPassword).mock.calls.length;

beforeEach(() => vi.clearAllMocks());

test("a username no one has is checked against a password as one that exists is", async () => {
  vi.mocked(userRepo.findWithPassword).mockResolvedValue(undefined);
  await expect(login("nobody", "guess")).rejects.toMatchObject({ status: 401 });
  await expect(login("nobody", "guess again")).rejects.toMatchObject({ status: 401 });
  expect(verifyPassword).toHaveBeenCalledTimes(2);
  expect(verifyPassword).toHaveBeenCalledWith("a hash", "guess");

  vi.mocked(userRepo.findWithPassword).mockResolvedValue({
    id: "alice",
    name: "Alice",
    username: "alice",
    passwordHash: "alice's hash",
    avatarUrl: null,
    createdAt: "now",
    updatedAt: "now",
  });
  await expect(login("alice", "guess")).rejects.toMatchObject({ status: 401 });
  expect(verifyPassword).toHaveBeenLastCalledWith("alice's hash", "guess");
});

test("the hash an unknown username is checked against is worked out at startup", async () => {
  expect(hashesBeforeAnyLogin).toBe(1);
  vi.mocked(userRepo.findWithPassword).mockResolvedValue(undefined);
  await expect(login("nobody", "guess")).rejects.toMatchObject({ status: 401 });
  expect(hashPassword).not.toHaveBeenCalled();
});
