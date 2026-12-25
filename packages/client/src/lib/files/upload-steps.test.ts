import { now } from "@newtab-todo/shared/iso";
import { describe, expect, test } from "vite-plus/test";
import type { Upload } from "~/lib/files/store";
import {
  CHANGED_WHILE_UPLOADING,
  KEEP_DELETED_MS,
  afterAnswer,
  nextStep,
} from "~/lib/files/upload-steps";

const NOW = 1_000_000_000;
const DAY = 24 * 60 * 60_000;

const upload = (fields: Partial<Upload> = {}): Upload => ({
  row: {
    id: "a1",
    taskId: "t1",
    name: "photo.jpg",
    mimeType: "image/jpeg",
    size: 10,
    thumbhash: null,
    hasThumb: false,
    createdAt: now(),
    updatedAt: now(),
  },
  uploaderId: "u1",
  posted: false,
  serverDeleted: false,
  attempts: 0,
  retryAt: 0,
  sizeMismatches: 0,
  ...fields,
});

const after = (from: Upload, request: Parameters<typeof afterAnswer>[1], status: number) =>
  afterAnswer(from, request, { status, error: `answered ${status}` }, NOW).next;

describe("nextStep", () => {
  test("a delete sends DELETE when the server has the row, then waits out Undo before dropping", () => {
    const deleted = upload({ posted: true, deletedAt: NOW });
    expect(nextStep(deleted, NOW)).toBe("delete");
    const sent = { ...deleted, serverDeleted: true };
    expect(nextStep(sent, NOW + KEEP_DELETED_MS - 1)).toBeUndefined();
    expect(nextStep(sent, NOW + KEEP_DELETED_MS)).toBe("drop");
    expect(nextStep(upload({ deletedAt: NOW, failed: "x" }), NOW + KEEP_DELETED_MS)).toBe("drop");
  });
});

describe("afterAnswer", () => {
  test("a task the server doesn't have yet is asked for again within a second, however often the upload failed before", () => {
    const next = after(upload({ attempts: 9 }), "insert", 404) as Upload;
    expect(next.failed).toBeUndefined();
    expect(next.taskMissingSince).toBe(NOW);
    expect(next.retryAt).toBeGreaterThan(NOW);
    expect(next.retryAt).toBeLessThanOrEqual(NOW + 1_000);
  });

  test("a task that stays missing is asked for less and less often, but never less than hourly", () => {
    const missingFor = (ms: number) =>
      after(upload({ taskMissingSince: NOW - ms }), "insert", 404) as Upload;
    expect(missingFor(30_000)).toMatchObject({
      taskMissingSince: NOW - 30_000,
      retryAt: NOW + 30_000,
    });
    expect(missingFor(7 * DAY).retryAt).toBe(NOW + 60 * 60_000);
  });

  test("a deleted task or file keeps the bytes for its Undo, asking again soon", () => {
    for (const request of ["insert", "upload-url", "complete"] as const) {
      const next = after(upload({ posted: request !== "insert" }), request, 410) as Upload;
      expect(next.goneSince, request).toBe(NOW);
      expect(next.retryAt, request).toBeLessThanOrEqual(NOW + 1_000);
      expect(next.failed, request).toBeUndefined();
    }
  });

  test("it's let go only when the server still says so once Undo can't bring it back", () => {
    const goneFor = (ms: number) => upload({ posted: true, goneSince: NOW - ms });
    expect(after(goneFor(KEEP_DELETED_MS - 1), "upload-url", 410)).toMatchObject({
      goneSince: NOW - KEEP_DELETED_MS + 1,
    });
    expect(after(goneFor(KEEP_DELETED_MS), "upload-url", 0)).toMatchObject({ posted: true });
    expect(after(goneFor(KEEP_DELETED_MS), "upload-url", 200)).toMatchObject({
      goneSince: undefined,
    });
    expect(after(goneFor(KEEP_DELETED_MS), "upload-url", 410)).toBe("discarded");
  });

  test("Undo of a delete the server has purged keeps the file, and says why it can't go", () => {
    const next = after(upload({ posted: true, serverDeleted: true }), "restore", 410) as Upload;
    expect(next.failed).toBe("answered 410");
  });

  test("unreachable, it tries at each of the backgrounds' 5-minute alarms; refused by a failing server, hourly", () => {
    const failing = upload({ attempts: 20 });
    expect((after(failing, "insert", 0) as Upload).retryAt).toBeLessThan(NOW + 5 * 60_000);
    expect((after(failing, "insert", 503) as Upload).retryAt).toBe(NOW + 60 * 60_000);
    // The whole file goes again each time
    expect((after(failing, "put", 0) as Upload).retryAt).toBe(NOW + 60 * 60_000);
  });

  test("a route this server doesn't have (501) retries with the bytes kept, so an older server catches up", () => {
    for (const request of ["insert", "upload-url", "complete", "delete", "restore"] as const) {
      const next = after(
        upload({ posted: true, deletedAt: request === "delete" ? NOW : undefined }),
        request,
        501,
      ) as Upload;
      expect(next.failed, request).toBeUndefined();
      expect(next.serverDeleted, request).toBe(false);
      expect(next.retryAt, request).toBeGreaterThan(NOW);
    }
  });

  test("an expired session holds everything", () => {
    expect(after(upload(), "insert", 401)).toBe("signed-out");
  });

  test("an attachment the purge removed is created again", () => {
    const posted = upload({ posted: true });
    expect((after(posted, "upload-url", 404) as Upload).posted).toBe(false);
    expect((after(posted, "complete", 404) as Upload).posted).toBe(false);
  });

  test("a size mismatch gets new URLs once, then fails", () => {
    const once = after(upload({ posted: true }), "complete", 400) as Upload;
    expect(once.failed).toBeUndefined();
    expect(once.sizeMismatches).toBe(1);
    expect((after(once, "complete", 400) as Upload).failed).toBe(CHANGED_WHILE_UPLOADING);
  });

  test("a failed PUT retries with new URLs", () => {
    const next = after(upload({ posted: true }), "put", 403) as Upload;
    expect(next.failed).toBeUndefined();
    expect(next.retryAt).toBeGreaterThan(NOW);
  });

  test("completing drops the entry, unless it was deleted meanwhile, which sends the DELETE", () => {
    expect(after(upload({ posted: true }), "complete", 200)).toBe("uploaded");
    const deleted = after(upload({ posted: true, deletedAt: NOW }), "complete", 200) as Upload;
    expect(nextStep(deleted, NOW)).toBe("delete");
  });

  test("a delete the server no longer has counts as done", () => {
    for (const status of [404, 410])
      expect(
        (after(upload({ posted: true, deletedAt: NOW }), "delete", status) as Upload).serverDeleted,
      ).toBe(true);
  });

  test("a restore of a row the purge removed creates it again", () => {
    const next = after(upload({ posted: true, serverDeleted: true }), "restore", 404) as Upload;
    expect(next).toMatchObject({ posted: false, serverDeleted: false });
  });
});
