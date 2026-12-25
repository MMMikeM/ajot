import { createCollection } from "@tanstack/db";
import { queryCollectionOptions } from "@tanstack/query-db-collection";
import { queryClient } from "~/lib/db/query-client";
import { client } from "~/lib/api";
import { ApiError } from "~/lib/api-client";
import { listRoutes } from "~/lib/list-routes";
import { getAuthToken } from "~/lib/auth/token";
import type { Attachment, Task, Category, Contact, Message, Note, ThreadRead } from "~/lib/types";
import { getBuildTarget } from "../build-target";
import { markStartup } from "~/lib/startup-timing";
import { restoreSnapshot } from "~/lib/db/snapshot";
import { SNAPSHOT_KEYS } from "~/lib/snapshot-store";
import { getSignedInUserId } from "~/lib/auth/current-user";
import { getServerUrl } from "~/lib/server-url";
import { syncFiles } from "~/lib/files/file-job";

const openSnapshot = async () => {
  markStartup("snapshot-read-start");
  try {
    await restoreSnapshot(queryClient, SNAPSHOT_KEYS);
    markStartup("snapshot-read-end");
  } catch (err) {
    console.warn("[db] snapshot unavailable, loading from the server:", err);
  }
};

const routes = listRoutes(client);

// Offline with no list saved, as after a fresh install or a change to the saved lists' schema, a
// list starts empty rather than wait for the network (an add waits for the tasks to load).
// `offlineFirst` is what runs the queryFn offline at all; with a list saved, its fetch fails and
// the retries pause until the device is back online.
const nothingSavedOffline = (key: string) =>
  !navigator.onLine && queryClient.getQueryData([key]) === undefined;

// Signed out, or on a 401 (which signs out), each queryFn returns [] rather than throwing: a
// query error during the first load puts the collection in an error state that rejects local
// inserts. Signed-out edits live as pending outbox transactions (lib/db/offline.ts) until the
// user signs in.
async function makeCollections() {
  if (getBuildTarget() === "server")
    return {
      categoriesCollection: null,
      tasksCollection: null,
      notesCollection: null,
      contactsCollection: null,
      attachmentsCollection: null,
      messagesCollection: null,
      threadReadsCollection: null,
    };

  await openSnapshot();
  return {
    contactsCollection: createCollection(
      queryCollectionOptions<Contact>({
        id: "contacts",
        queryKey: ["contacts"] as const,
        networkMode: "offlineFirst",
        queryFn: async () => {
          if (!getAuthToken() || nothingSavedOffline("contacts")) return [];
          const res = await routes.contacts();
          if (res.status === 401) return [];
          if (!res.ok) throw new Error("Failed to fetch contacts");
          return res.json();
        },
        queryClient,
        getKey: (item) => item.id,
        retry: () => !!getAuthToken(),
      }),
    ),
    categoriesCollection: createCollection(
      queryCollectionOptions<Category>({
        id: "categories",
        queryKey: ["categories"] as const,
        networkMode: "offlineFirst",
        queryFn: async () => {
          if (!getAuthToken() || nothingSavedOffline("categories")) return [];
          const res = await routes.categories();
          if (res.status === 401) return [];
          if (!res.ok) throw new Error("Failed to fetch categories");
          // The response schema marks collaborators nullish (shared with the mutation routes),
          // but the list endpoint always includes them
          return (await res.json()) as Category[];
        },
        queryClient,
        getKey: (item) => item.id,
        retry: () => !!getAuthToken(),
      }),
    ),
    tasksCollection: createCollection(
      queryCollectionOptions<Task>({
        id: "tasks",
        queryKey: ["tasks"] as const,
        networkMode: "offlineFirst",
        queryFn: async () => {
          if (!getAuthToken() || nothingSavedOffline("tasks")) return [];
          const res = await routes.tasks();
          if (res.status === 401) return [];
          if (!res.ok) throw new Error("Failed to fetch tasks");
          return res.json();
        },
        queryClient,
        getKey: (item) => item.id,
        retry: () => !!getAuthToken(),
      }),
    ),
    notesCollection: createCollection(
      queryCollectionOptions<Note>({
        id: "notes",
        queryKey: ["notes"] as const,
        networkMode: "offlineFirst",
        queryFn: async () => {
          if (!getAuthToken() || nothingSavedOffline("notes")) return [];
          const res = await routes.notes();
          if (res.status === 401) return [];
          if (!res.ok) throw new Error("Failed to fetch notes");
          return res.json();
        },
        queryClient,
        getKey: (item) => item.id,
        retry: () => !!getAuthToken(),
      }),
    ),
    messagesCollection: createCollection(
      queryCollectionOptions<Message>({
        id: "messages",
        queryKey: ["messages"] as const,
        networkMode: "offlineFirst",
        queryFn: async () => {
          if (!getAuthToken() || nothingSavedOffline("messages")) return [];
          const res = await routes.messages();
          // Wider than this server's types: one from before conversations answers 501
          const status: number = res.status;
          if (status === 401 || status === 501) return [];
          if (!res.ok) throw new ApiError(status, "/api/messages");
          return res.json();
        },
        queryClient,
        getKey: (item) => item.id,
        retry: () => !!getAuthToken(),
      }),
    ),
    threadReadsCollection: createCollection(
      queryCollectionOptions<ThreadRead>({
        id: "threadReads",
        queryKey: ["threadReads"] as const,
        networkMode: "offlineFirst",
        queryFn: async () => {
          if (!getAuthToken() || nothingSavedOffline("threadReads")) return [];
          const res = await routes.threadReads();
          // Wider than this server's types: one from before reads were kept answers 501
          const status: number = res.status;
          if (status === 401 || status === 501) return [];
          if (!res.ok) throw new ApiError(status, "/api/thread-reads");
          return res.json();
        },
        queryClient,
        getKey: (item) => item.id,
        retry: () => !!getAuthToken(),
      }),
    ),
    attachmentsCollection: createCollection(
      queryCollectionOptions<Attachment>({
        id: "attachments",
        queryKey: ["attachments"] as const,
        networkMode: "offlineFirst",
        queryFn: async () => {
          const token = getAuthToken();
          if (!token || nothingSavedOffline("attachments")) return [];
          const fetchedAt = Date.now();
          const res = await routes.attachments();
          // Wider than this server's types: one from before attachments answers 404
          const status: number = res.status;
          if (status === 401 || status === 404) return [];
          if (!res.ok) throw new ApiError(status, "/api/attachments");
          const rows = await res.json();
          // A fresh list: save the thumbnails it shows and let go of what it no longer does
          const userId = getSignedInUserId();
          const session = { token, serverUrl: getServerUrl(), userId };
          const stillSignedIn = () => getSignedInUserId() === userId;
          void syncFiles({ session, stillSignedIn, rows, fetchedAt });
          return rows;
        },
        queryClient,
        getKey: (item) => item.id,
        retry: () => !!getAuthToken(),
      }),
    ),
  };
}

// Null in the SSR prerender, which has no IndexedDB: the routes that read them never render there
const collections = await makeCollections();
export const tasksCollection = collections.tasksCollection!;
export const categoriesCollection = collections.categoriesCollection!;
export const notesCollection = collections.notesCollection!;
export const contactsCollection = collections.contactsCollection!;
export const attachmentsCollection = collections.attachmentsCollection!;
export const messagesCollection = collections.messagesCollection!;
export const threadReadsCollection = collections.threadReadsCollection!;
