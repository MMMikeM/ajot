import { getAuthToken, subscribeAuthToken } from "~/lib/auth/token";
import { getSignedInUserId } from "~/lib/auth/current-user";
import { getServerUrl } from "~/lib/server-url";
import { getBuildTarget } from "~/lib/build-target";
import { attachmentsCollection, tasksCollection } from "~/lib/db/collections";
import { retryWaitingNow, subscribeUploads } from "~/lib/files/store";
import { queueFile, type Refusal } from "~/lib/files/attach";
import { createUploadSender } from "~/lib/files/sender";
import { tasksChanged } from "~/lib/files/uploads";
import { refreshAttachmentsConfig } from "~/lib/attachments/config";
import type { Attachment } from "~/lib/types";
import { whenIdle } from "~/lib/when-idle";

let retryTimer: ReturnType<typeof setTimeout> | undefined;

/** Sends what's waiting; a call during a run makes it run again once it's done. */
export const sendUploads = createUploadSender(
  () => {
    const token = getAuthToken();
    return token ? { token, serverUrl: getServerUrl(), userId: getSignedInUserId() } : null;
  },
  {
    // The uploader's page shows it uploaded at once, rather than when its broadcast comes back
    onUploaded: (row) =>
      void attachmentsCollection.utils.writeUpsert(row as Attachment).catch(console.error),
    onRetryAt: (at) => {
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => void sendUploads(), Math.max(0, at - Date.now()));
    },
  },
);

type SyncRegistration = ServiceWorkerRegistration & {
  sync?: { register: (tag: string) => Promise<void> };
};

// The PWA's worker sends it once the device is online, even after this page has closed. Chromium
// only; elsewhere the next open page does.
const sendFromWorkerWhenOnline = () => {
  if (getBuildTarget() !== "browser" || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.ready
    .then((reg: SyncRegistration) => reg.sync?.register("ajot-uploads"))
    .catch(console.error);
};

export type Refused = { name: string; reason: Refusal | "signed-out" };

/**
 * Saves each file on this device and queues it, so it shows at once and survives the tab closing.
 * Resolves with the files it couldn't add.
 */
export const attachFiles = async (taskId: string, files: File[], maxBytes: number) => {
  const uploaderId = getSignedInUserId();
  if (!uploaderId) return files.map((file): Refused => ({ name: file.name, reason: "signed-out" }));
  const refused: Refused[] = [];
  for (const file of files) {
    const reason = await queueFile(file, { taskId, uploaderId, maxBytes });
    if (reason) {
      refused.push({ name: file.name, reason });
      continue;
    }
    sendFromWorkerWhenOnline();
    void sendUploads();
  }
  return refused;
};

// Opening the app or reconnecting is the chance a backoff was waiting for, however long it had left
const sendWaitingNow = () => retryWaitingNow().catch(console.error).then(sendUploads);

// A file can be sent before its task's add or Undo, which goes from the outbox. The uploads this
// makes due are sent by the listener on every change to them (initAttachments).
const watchTasks = () =>
  tasksCollection.subscribeChanges(
    (changes) => {
      const isUnsent = (change: (typeof changes)[number]) => change.value.$hasPendingWrites;
      const back = changes.filter((change) => change.type === "insert" && isUnsent(change));
      const landed = changes.filter((change) => change.type !== "delete" && !isUnsent(change));
      if (back.length === 0 && landed.length === 0) return;
      const ids = (of: typeof changes) => new Set(of.map((change) => change.value.id));
      tasksChanged({ back: ids(back), landed: ids(landed) }).catch(console.error);
    },
    // Left out, the first change to each row arrives as an insert, so an edit would pass for an Undo
    { includeInitialState: false },
  );

// Asks the browser not to clear this origin's storage under pressure, which would take the saved
// files and a waiting upload's only copy with it. The extensions' storage isn't cleared that way.
const keepStorage = () => {
  if (getBuildTarget() !== "browser" || !navigator.storage?.persist) return;
  navigator.storage.persist().catch(console.error);
};

export const initAttachments = () => {
  // Most opens have nothing queued, and neither can wait on the lists
  whenIdle(() => {
    if (getAuthToken()) {
      refreshAttachmentsConfig().catch(console.error);
      keepStorage();
    }
    void sendWaitingNow();
    // Another tab's change, such as one that closed mid-upload, is this tab's to send. Its own
    // drain's changes call this too, which costs one run that finds nothing due.
    subscribeUploads(() => void sendUploads());
    watchTasks();
  });
  addEventListener("online", () => void sendWaitingNow());
  subscribeAuthToken(() => {
    if (!getAuthToken()) return;
    refreshAttachmentsConfig().catch(console.error);
    keepStorage();
    void sendUploads();
  });
};
