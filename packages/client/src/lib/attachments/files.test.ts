import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { loadBlob } from "~/lib/attachments/files";
import { forgetSavedFiles, readBlob } from "~/lib/files/store";

const signedIn = vi.hoisted(() => ({ userId: "me" as string | null }));

vi.mock("~/lib/auth/current-user", () => ({ getSignedInUserId: () => signedIn.userId }));
vi.mock("~/lib/api", () => ({
  client: {
    api: {
      attachments: {
        urls: { $post: async () => Response.json([{ id: "a1", url: "https://bucket.test/a/a1" }]) },
      },
    },
  },
}));

beforeEach(() => {
  indexedDB.deleteDatabase("ajot-files");
  signedIn.userId = "me";
  vi.stubGlobal("navigator", { onLine: true });
});

afterEach(() => vi.unstubAllGlobals());

const bucketAnswers = (meanwhile?: () => Promise<void>) =>
  vi.stubGlobal("fetch", async () => {
    await meanwhile?.();
    return new Response(new Blob(["photo"]));
  });

test("a file opened once is saved for opening offline", async () => {
  bucketAnswers();
  await loadBlob("a1", "file");
  expect(await readBlob("a1", "file")).toMatchObject({ userId: "me", pinned: false });
});

test("signing out while a file loads doesn't leave it on the device", async () => {
  bucketAnswers(async () => {
    signedIn.userId = null;
    await forgetSavedFiles("me");
  });
  await loadBlob("a1", "file");
  expect(await readBlob("a1", "file")).toBeUndefined();
});
