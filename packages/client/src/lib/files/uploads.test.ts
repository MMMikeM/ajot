import "fake-indexeddb/auto";
import { now as stamp } from "@newtab-todo/shared/iso";
import { beforeEach, describe, expect, test } from "vite-plus/test";
import { addUpload, readBlob, readUploads, retryWaitingNow, type Upload } from "~/lib/files/store";
import { KEEP_DELETED_MS } from "~/lib/files/upload-steps";
import {
  deleteUpload,
  drainUploads,
  tasksChanged,
  undoDeleteUpload,
  uploadsAwaitRetry,
  type DrainDeps,
} from "~/lib/files/uploads";

const SESSION = { token: "tok", serverUrl: "https://ajot.test", userId: "u1" };

const entry = (id: string, fields: Partial<Upload> = {}): Upload => ({
  row: {
    id,
    taskId: "t1",
    name: "photo.jpg",
    mimeType: "image/jpeg",
    size: 3,
    thumbhash: null,
    hasThumb: true,
    createdAt: stamp(),
    updatedAt: stamp(),
  },
  uploaderId: "u1",
  posted: false,
  serverDeleted: false,
  attempts: 0,
  retryAt: 0,
  sizeMismatches: 0,
  ...fields,
});

type Handler = (body: unknown, init: RequestInit) => Response | Promise<Response>;

/** Answers each `METHOD path` with its handler, recording every request. */
const server = (handlers: Record<string, Handler>) => {
  const sent: string[] = [];
  const fetch: DrainDeps["fetch"] = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const key = `${init.method} ${url.origin === SESSION.serverUrl ? url.pathname : url.href}`;
    sent.push(key);
    const handler = handlers[key];
    if (!handler) return Response.json({ error: `no handler for ${key}` }, { status: 500 });
    return handler(typeof init.body === "string" ? JSON.parse(init.body) : init.body, init);
  };
  return { sent, fetch };
};

let now = 1_000_000_000;
const deps = (fetch: DrainDeps["fetch"]): DrainDeps => ({
  fetch,
  locks: { request: (async (_name: string, run: () => unknown) => run()) as never },
  now: () => now,
});

const happyPath = (seen: Record<string, unknown> = {}): Record<string, Handler> => ({
  "POST /api/attachments": (body) => Response.json(body),
  "POST /api/attachments/upload-url": (body) => {
    seen.uploadUrl = body;
    return Response.json({ file: "https://bucket.test/file", thumb: "https://bucket.test/thumb" });
  },
  "PUT https://bucket.test/thumb": (body, init) => {
    seen.thumbType = new Headers(init.headers).get("content-type");
    return new Response(null, { status: 200 });
  },
  "PUT https://bucket.test/file": (_body, init) => {
    seen.fileType = new Headers(init.headers).get("content-type");
    return new Response(null, { status: 200 });
  },
  "POST /api/attachments/complete": () => Response.json({ id: "a1", uploadedAt: "now" }),
});

beforeEach(() => {
  indexedDB.deleteDatabase("ajot-files");
  now = 1_000_000_000;
});

describe("drainUploads", () => {
  const uploadDeletedOnServer = async () => {
    await addUpload(entry("a1", { posted: true }), {
      file: new Blob(["abc"]),
      thumb: new Blob(["tt"]),
    });
    const { fetch } = server({
      ...happyPath(),
      "POST /api/attachments/upload-url": () =>
        Response.json({ error: "That task was deleted." }, { status: 410 }),
    });
    return drainUploads(SESSION, deps(fetch));
  };

  test("a task deleted while its file uploads, then brought back by Undo, still gets the file", async () => {
    const retryAt = await uploadDeletedOnServer();
    expect(await readBlob("a1", "file")).toMatchObject({ pinned: true });
    now = retryAt!;
    const { sent, fetch } = server(happyPath());
    await drainUploads(SESSION, deps(fetch));
    expect(sent.at(-1)).toBe("POST /api/attachments/complete");
    expect(await readUploads()).toEqual([]);
  });

  test("one deleted on the server for good is let go, bytes and all", async () => {
    await uploadDeletedOnServer();
    now += KEEP_DELETED_MS;
    const { fetch } = server({
      ...happyPath(),
      "POST /api/attachments/upload-url": () =>
        Response.json({ error: "That task was deleted." }, { status: 410 }),
    });
    await drainUploads(SESSION, deps(fetch));
    expect(await readUploads()).toEqual([]);
    expect(await readBlob("a1", "file")).toBeUndefined();
  });

  test("inserts, sends the thumbnail then the file, completes, and keeps the bytes as a cache", async () => {
    await addUpload(entry("a1"), { file: new Blob(["abc"]), thumb: new Blob(["tt"]) });
    const seen: Record<string, unknown> = {};
    const { sent, fetch } = server(happyPath(seen));
    expect(await drainUploads(SESSION, deps(fetch))).toBeUndefined();
    expect(sent).toEqual([
      "POST /api/attachments",
      "POST /api/attachments/upload-url",
      "PUT https://bucket.test/thumb",
      "PUT https://bucket.test/file",
      "POST /api/attachments/complete",
    ]);
    expect(seen).toEqual({
      uploadUrl: { id: "a1", thumbSize: 2 },
      thumbType: "image/jpeg",
      fileType: "image/jpeg",
    });
    expect(await readUploads()).toEqual([]);
    expect(await readBlob("a1", "file")).toMatchObject({ pinned: false });
  });

  test("a file off the open-in-tab list is sent as octet-stream", async () => {
    const upload = entry("a1");
    upload.row = { ...upload.row, mimeType: "text/html", hasThumb: false };
    await addUpload(upload, { file: new Blob(["abc"]) });
    const seen: Record<string, unknown> = {};
    await drainUploads(SESSION, deps(server(happyPath(seen)).fetch));
    expect(seen.fileType).toBe("application/octet-stream");
  });

  test("another account's uploads wait for it", async () => {
    await addUpload(entry("a1", { uploaderId: "u2" }), { file: new Blob(["abc"]) });
    const { sent, fetch } = server(happyPath());
    await drainUploads(SESSION, deps(fetch));
    await drainUploads({ ...SESSION, userId: null }, deps(fetch));
    expect(sent).toEqual([]);
  });

  test("a task not synced yet waits, and says when to come back", async () => {
    await addUpload(entry("a1"), { file: new Blob(["abc"]), thumb: new Blob(["tt"]) });
    const { sent, fetch } = server({
      ...happyPath(),
      "POST /api/attachments": () => Response.json({ error: "No task" }, { status: 404 }),
    });
    const retryAt = await drainUploads(SESSION, deps(fetch));
    expect(sent).toEqual(["POST /api/attachments"]);
    expect(retryAt).toBeGreaterThan(now);
    expect((await readUploads())[0]).toMatchObject({ posted: false, taskMissingSince: now });
  });

  test("a refusal keeps the bytes and stops", async () => {
    await addUpload(entry("a1"), { file: new Blob(["abc"]), thumb: new Blob(["tt"]) });
    const { fetch } = server({
      ...happyPath(),
      "POST /api/attachments": () =>
        Response.json({ error: "That's over your 2048 MB of files." }, { status: 413 }),
    });
    expect(await drainUploads(SESSION, deps(fetch))).toBeUndefined();
    expect((await readUploads())[0]?.failed).toBe("That's over your 2048 MB of files.");
    expect(await readBlob("a1", "file")).toMatchObject({ pinned: true });
  });

  test("a network failure mid-upload retries later, from new URLs", async () => {
    await addUpload(entry("a1", { posted: true }), {
      file: new Blob(["abc"]),
      thumb: new Blob(["tt"]),
    });
    const { sent, fetch } = server({
      ...happyPath(),
      "PUT https://bucket.test/file": () => Promise.reject(new TypeError("offline")),
    });
    await drainUploads(SESSION, deps(fetch));
    expect(sent.at(-1)).toBe("PUT https://bucket.test/file");
    expect((await readUploads())[0]).toMatchObject({ posted: true, attempts: 1 });
  });

  test("deleted before it was sent: nothing goes, and it's dropped once Undo is over", async () => {
    await addUpload(entry("a1"), { file: new Blob(["abc"]) });
    await deleteUpload("a1", now);
    const { sent, fetch } = server(happyPath());
    // The toast's time stops while the page is hidden, so its Undo can be pressed much later
    now += 60 * 60_000;
    expect(await drainUploads(SESSION, deps(fetch))).toBeGreaterThan(now);
    expect(await readBlob("a1", "file")).toBeDefined();
    now += KEEP_DELETED_MS;
    await drainUploads(SESSION, deps(fetch));
    expect(sent).toEqual([]);
    expect(await readUploads()).toEqual([]);
    expect(await readBlob("a1", "file")).toBeUndefined();
  });

  test("deleted after it was sent: DELETE, then Undo restores it before finishing", async () => {
    await addUpload(entry("a1", { posted: true }), {
      file: new Blob(["abc"]),
      thumb: new Blob(["tt"]),
    });
    await deleteUpload("a1", now);
    const { sent, fetch } = server({
      ...happyPath(),
      "DELETE /api/attachments": () => Response.json({}),
      "PUT /api/attachments": () => Response.json({}),
    });
    await drainUploads(SESSION, deps(fetch));
    expect(sent).toEqual(["DELETE /api/attachments"]);
    await undoDeleteUpload("a1");
    await drainUploads(SESSION, deps(fetch));
    expect(sent).toEqual([
      "DELETE /api/attachments",
      "PUT /api/attachments",
      "POST /api/attachments/upload-url",
      "PUT https://bucket.test/thumb",
      "PUT https://bucket.test/file",
      "POST /api/attachments/complete",
    ]);
    expect(await readUploads()).toEqual([]);
  });
});

describe("uploadsAwaitRetry", () => {
  test("a failed request backing off waits for a retry, for its own account", async () => {
    await addUpload(entry("a1", { posted: true, attempts: 1, retryAt: now + 5_000 }), {
      file: new Blob(["abc"]),
    });
    expect(await uploadsAwaitRetry("u1")).toBe(true);
    expect(await uploadsAwaitRetry("u2")).toBe(false);
  });

  test("one waiting for its task to reach the server does too", async () => {
    await addUpload(entry("a1"), { file: new Blob(["abc"]) });
    const { fetch } = server({
      "POST /api/attachments": () => Response.json({ error: "No task" }, { status: 404 }),
    });
    await drainUploads(SESSION, deps(fetch));
    expect(await uploadsAwaitRetry("u1")).toBe(true);
  });

  test("a refusal, or a delete waiting out its Undo, doesn't", async () => {
    await addUpload(entry("a1", { attempts: 1, failed: "No." }), { file: new Blob(["abc"]) });
    await addUpload(entry("a2"), { file: new Blob(["abc"]) });
    await deleteUpload("a2", now);
    expect(await uploadsAwaitRetry("u1")).toBe(false);
  });
});

describe("tasksChanged", () => {
  const HOUR = 60 * 60_000;
  const none: ReadonlySet<string> = new Set();
  const add = (id: string, taskId: string, fields: Partial<Upload>) => {
    const upload = entry(id, { retryAt: now + HOUR, ...fields });
    upload.row = { ...upload.row, taskId };
    return addUpload(upload, { file: new Blob(["abc"]) });
  };
  const byId = async (id: string) => (await readUploads()).find((u) => u.row.id === id);

  test("a task reaching the server sends the files waiting for it, and no others", async () => {
    await add("missing", "t1", { taskMissingSince: now - HOUR });
    await add("gone", "t1", { goneSince: now - HOUR });
    await add("failing", "t1", { attempts: 6 });
    await add("other", "t2", { taskMissingSince: now - HOUR });
    await tasksChanged({ back: none, landed: new Set(["t1"]) });
    expect(await byId("missing")).toMatchObject({ retryAt: 0, taskMissingSince: undefined });
    expect(await byId("gone")).toMatchObject({ retryAt: 0, goneSince: now - HOUR });
    expect((await byId("failing"))?.retryAt).toBe(now + HOUR);
    expect((await byId("other"))?.retryAt).toBe(now + HOUR);
  });

  test("a task Undo put back, not sent yet, keeps its files from being given up on", async () => {
    await add("gone", "t1", { goneSince: now - KEEP_DELETED_MS });
    await tasksChanged({ back: new Set(["t1"]), landed: none });
    expect(await byId("gone")).toMatchObject({ retryAt: now + HOUR, goneSince: undefined });
  });
});

describe("retryWaitingNow", () => {
  test("makes every waiting upload due, but leaves a refused one alone", async () => {
    await addUpload(entry("waiting", { attempts: 6, retryAt: now + 3_600_000 }), {
      file: new Blob(["abc"]),
    });
    await addUpload(entry("refused", { retryAt: now + 3_600_000, failed: "Too big" }), {
      file: new Blob(["abc"]),
    });
    await retryWaitingNow();
    const byId = new Map((await readUploads()).map((u) => [u.row.id, u]));
    expect(byId.get("waiting")).toMatchObject({ retryAt: 0, attempts: 6 });
    expect(byId.get("refused")?.retryAt).toBe(now + 3_600_000);
  });
});
