import { useSyncExternalStore } from "react";
import { getAuthToken, subscribeAuthToken } from "~/lib/auth/token";
import { getSignedInUserId } from "~/lib/auth/current-user";
import { shareSessionWithBackground } from "~/lib/auth/session";
import {
  tasksCollection,
  categoriesCollection,
  notesCollection,
  contactsCollection,
  attachmentsCollection,
  messagesCollection,
  threadReadsCollection,
} from "~/lib/db/collections";
import { refreshPushSubscription, registerPushIfAllowed } from "~/lib/sync/push";
import { createBackoff } from "~/lib/sync/backoff";
import { getBuildTarget } from "~/lib/build-target";
import { getServerUrl } from "~/lib/server-url";
import { client } from "~/lib/api";
import { eventStreamUrl, openEventStream } from "~/lib/sync/stream-url";
import { ext } from "~/lib/ext";
import { SSE_DATA_CHANGED, MSG_GET_STATUS, MSG_BG_STATUS, MSG_SYNC_ALL } from "~/lib/constants";
import type { ModelName, MutationEvent } from "~/lib/constants";
import { createExternalStore } from "~/lib/external-store";
import { offline } from "~/lib/db/offline";
import { writeDeleted } from "~/lib/db/synced-writes";
import { trackSyncState, type SyncState } from "~/lib/sync/sync-state";
import { shareSessionWithWorker } from "~/lib/sync/worker-session";
import { checkForUpdate } from "~/lib/sync/register-sw";
import { whenIdle } from "~/lib/when-idle";

let stream: ReturnType<typeof openEventStream> | null = null;
// Bumped by each connect and disconnect: a connect still waiting for its ticket opens nothing once
// a later one has started, or the page has gone offline
let connectAttempt = 0;
let streamWasOpen = false;

// Firefox's persistent MV2 background page holds the SSE connection for every tab. Chrome's MV3
// service worker can't hold an EventSource, so each Chrome tab connects itself.
const backgroundHoldsSse = () => location.protocol === "moz-extension:";

const syncStateStore = createExternalStore<SyncState>("disconnected");
export const useSyncState = syncStateStore.useStore;
const ownSyncState = trackSyncState(syncStateStore.set);

const countPending = () => offline.getPendingCount() + offline.getRunningCount();

let pendingSnapshot = 0;
const pendingListeners = new Set<() => void>();
let pendingInterval: ReturnType<typeof setInterval> | null = null;

const subscribePending = (cb: () => void) => {
  pendingListeners.add(cb);
  if (pendingListeners.size === 1) {
    pendingInterval = setInterval(() => {
      const next = countPending();
      if (next !== pendingSnapshot) {
        pendingSnapshot = next;
        pendingListeners.forEach((fn) => fn());
      }
    }, 200);
  }
  return () => {
    pendingListeners.delete(cb);
    if (pendingListeners.size === 0 && pendingInterval !== null) {
      clearInterval(pendingInterval);
      pendingInterval = null;
    }
  };
};

export const usePendingMutations = () =>
  useSyncExternalStore(subscribePending, () => pendingSnapshot) > 0;

const collectionMap = {
  tasks: tasksCollection,
  categories: categoriesCollection,
  notes: notesCollection,
  contacts: contactsCollection,
  attachments: attachmentsCollection,
  messages: messagesCollection,
  threadReads: threadReadsCollection,
} as const;

const isSynced = (model: ModelName): model is keyof typeof collectionMap => model in collectionMap;

const refetchAll = () => {
  for (const collection of Object.values(collectionMap))
    collection.utils.refetch().catch(console.error);
};

// A list no component reads is never fetched, or saved for opening offline: notes and attachments,
// until a task is opened. Subscribed to rather than preloaded, since the library drops a list, and
// its cached rows, once nothing has read it for five minutes.
const keepListsLoaded = () => {
  const lists: { subscribeChanges: (onChange: () => void) => unknown }[] =
    Object.values(collectionMap);
  for (const list of lists) list.subscribeChanges(() => {});
};

type SyncedCollection = (typeof collectionMap)[keyof typeof collectionMap];

const writeMutation = (collection: SyncedCollection, event: MutationEvent) => {
  switch (event.action) {
    case "insert":
      console.log(`[sse] writeUpsert → ${event.model}`);
      return collection.utils.writeUpsert(event.data as never);
    case "update":
      console.log(`[sse] writeUpdate → ${event.model}`);
      return collection.utils.writeUpdate(event.data as never);
    case "delete":
      console.log(`[sse] writeDelete → ${event.model}`);
      // Already gone, as on the device that made the change once its own response has landed
      return writeDeleted(collection, (event.data as { id: string }).id);
    default:
      console.log(`[sse] unknown action ${String(event.action)}, refetching all`);
      refetchAll();
  }
};

const applyMutation = async (event: MutationEvent) => {
  console.log(`[sse] received ${event.model}.${event.action}`, event.data);
  // A model this build has no collection for has nothing on this page to change
  if (!isSynced(event.model)) return;
  const collection = collectionMap[event.model];
  try {
    // Nothing on this page has read it yet, so it holds no rows to change: load it, which also
    // saves the change for a page opened offline
    if (collection.status !== "ready") await collection.preload();
    await writeMutation(collection, event);
  } catch (err) {
    // e.g. an update for a row this device never received
    console.error("[sse] write rejected, refetching all", err);
    refetchAll();
  }
};

const handleSSEData = (data: string) => {
  if (!data) {
    refetchAll();
    return;
  }
  try {
    const event = JSON.parse(data) as MutationEvent;
    void applyMutation(event);
  } catch {
    refetchAll();
  }
};

const sseBackoff = createBackoff(() => void connectSSE());

const disconnectSSE = () => {
  connectAttempt++;
  sseBackoff.cancel();
  stream?.close();
  stream = null;
};

const connectSSE = async () => {
  disconnectSSE();
  const attempt = connectAttempt;
  const token = getAuthToken();
  if (!token) {
    ownSyncState.stopped();
    return;
  }

  ownSyncState.connecting();
  let url: string;
  try {
    url = await eventStreamUrl({ serverUrl: getServerUrl(), token }, client);
  } catch {
    if (attempt !== connectAttempt) return;
    ownSyncState.failed();
    sseBackoff.schedule();
    return;
  }
  if (attempt !== connectAttempt) return;
  stream = openEventStream(
    url,
    {
      [SSE_DATA_CHANGED]: (e) => handleSSEData(e.data),
      open: () => {
        ownSyncState.opened();
        sseBackoff.reset();
        refetchAll();
        // A deploy restarts the server, which drops the stream, so its reopening is the first sign
        // of one
        if (streamWasOpen) checkForUpdate();
        streamWasOpen = true;
      },
    },
    () => {
      stream = null;
      ownSyncState.failed();
      sseBackoff.schedule();
    },
  );
};

const restartSSE = () => {
  sseBackoff.reset();
  ownSyncState.restart();
  void connectSSE();
};

const reconnect = () => {
  restartSSE();
  if (getAuthToken() && getBuildTarget() === "browser") void registerPushIfAllowed();
};

const listenNetworkChanges = () => {
  window.addEventListener("offline", () => {
    disconnectSSE();
    ownSyncState.stopped();
  });
  window.addEventListener("online", () => {
    if (stream) return;
    restartSSE();
  });
};

const listenExtensionMessages = () => {
  ext.runtime.onMessage.addListener((message: unknown) => {
    const msg = message as { type?: string; payload?: MutationEvent; state?: SyncState };
    if (msg?.type === MSG_BG_STATUS && msg.state && backgroundHoldsSse()) {
      syncStateStore.set(msg.state);
    } else if (msg?.type === "SSE_MUTATION" && msg.payload) {
      // Any message from the background page means the SSE connection is alive.
      syncStateStore.set("connected");
      void applyMutation(msg.payload);
    } else if (msg?.type === MSG_SYNC_ALL) {
      if (backgroundHoldsSse()) syncStateStore.set("connected");
      // A tab with its own open SSE stream already applied the change this push announces.
      else if (stream?.isOpen()) return;
      refetchAll();
    }
  });
};

const listenSwMessages = () => {
  navigator.serviceWorker?.addEventListener("message", (event) => {
    if (event.data?.type === MSG_SYNC_ALL) refetchAll();
  });
};

export const initSync = () => {
  const target = getBuildTarget();
  whenIdle(keepListsLoaded);
  if (target === "browser" || (target === "extension" && !backgroundHoldsSse())) {
    if (!stream && getAuthToken()) void connectSSE();
    subscribeAuthToken(reconnect);
    listenNetworkChanges();
  }
  if (target === "browser") {
    listenSwMessages();
    const shareSession = () => void shareSessionWithWorker(getAuthToken(), getSignedInUserId());
    shareSession();
    if (getAuthToken()) refreshPushSubscription().catch(console.error);
    subscribeAuthToken(shareSession);
  }
  if (target === "extension") {
    listenExtensionMessages();
    shareSessionWithBackground();
    if (!backgroundHoldsSse()) return;
    // The background page broadcasts only later changes, so without asking the indicator would
    // be stuck at "Offline" on a fresh tab.
    syncStateStore.set(navigator.onLine ? "connecting" : "disconnected");
    ext.runtime
      .sendMessage({ type: MSG_GET_STATUS })
      .then((resp: unknown) => {
        const r = resp as { type?: string; state?: SyncState };
        if (r?.type === MSG_BG_STATUS && r.state) syncStateStore.set(r.state);
      })
      .catch(() => {}); // background not yet ready — first SYNC_* message will update state
  }
};
