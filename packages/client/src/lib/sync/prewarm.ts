import type { PushRows } from "@newtab-todo/shared/push-payload";
import { OWNER_KEY, SNAPSHOT_KEYS, changeSnapshot } from "~/lib/snapshot-store";
import { applyRows } from "~/lib/sync/saved-rows";
import { ApiError, apiClient, type SignedInSession } from "~/lib/api-client";
import { listRoutes, type ListKey } from "~/lib/list-routes";
import { rowsOf, type FilesRun } from "~/lib/files/file-job";

type GetSession = () => Promise<SignedInSession | null>;

const fetchList = async (routes: ReturnType<typeof listRoutes>, key: ListKey) => {
  const res = await routes[key]();
  if (!res.ok) throw new ApiError(res.status, `/api/${key}`);
  return [key, (await res.json()) as unknown] as const;
};

const sameSession = (a: SignedInSession | null, b: SignedInSession) =>
  a?.token === b.token && a.serverUrl === b.serverUrl;

// Rows from another account (a device signed out while offline, still subscribed) never land
const saveRows = async (getSession: GetSession, rows: PushRows) => {
  const session = await getSession();
  if (!session || session.userId !== rows.userId) return;
  const models = [...new Set(rows.events.map((event) => event.model))];
  await changeSnapshot([...models, OWNER_KEY], (saved) => {
    const owner = saved.get(OWNER_KEY);
    if (owner !== undefined && owner !== rows.userId) return [];
    return [...applyRows(saved, rows.events), [OWNER_KEY, rows.userId]];
  });
};

/** What a run saved: the session it ran for, and its attachments list when that answered 200. */
export type PrewarmRun = {
  session: SignedInSession;
  stillSignedIn: () => Promise<boolean>;
  attachments?: unknown;
  startedAt: number;
};

/** `arrived` collects the rows pushed during the fetch, whose lists may be too old to have them. */
const prewarmOnce = async (
  getSession: GetSession,
  arrived: PushRows[],
): Promise<PrewarmRun | undefined> => {
  const session = await getSession();
  if (!session) return undefined;
  arrived.length = 0;
  const startedAt = Date.now();
  const routes = listRoutes(apiClient(session));
  const results = await Promise.allSettled(SNAPSHOT_KEYS.map((key) => fetchList(routes, key)));
  // Signed out or into another account meanwhile: the next tab must not open on these lists
  if (!sameSession(await getSession(), session)) return undefined;
  const lists = results.flatMap((result) => {
    if (result.status === "fulfilled") return [result.value];
    console.error("[prewarm]", result.reason);
    return [];
  });
  if (lists.length === 0) return undefined;
  const owner = session.userId ?? undefined;
  // A list that failed to fetch keeps what was saved, unless that was another account's
  await changeSnapshot([OWNER_KEY], (saved) => {
    const fetched = new Map<string, unknown>(lists);
    const missing = saved.get(OWNER_KEY) === owner ? [] : SNAPSHOT_KEYS;
    const pushed = arrived.filter((rows) => rows.userId === owner).flatMap((rows) => rows.events);
    return [
      ...missing.map((key) => [key, undefined] as const),
      ...fetched,
      ...applyRows(fetched, pushed),
      [OWNER_KEY, owner],
    ];
  });
  return {
    session,
    stillSignedIn: async () => (await getSession())?.userId === session.userId,
    attachments: lists.find(([key]) => key === "attachments")?.[1],
    startedAt,
  };
};

/**
 * Saves the server's lists where a page reads them on startup, so one opened offline shows what
 * the server last had. A push's rows are saved at once, before its own fetch and without waiting
 * for one already running, so they're kept if either fails or hangs. The returned function never
 * rejects, and resolves with what the run saved; fetches run one at a time, so an earlier one can
 * never save over a later one.
 */
export const createPrewarm = (getSession: GetSession) => {
  let fetching: Promise<PrewarmRun | undefined> = Promise.resolve(undefined);
  let savingRows = Promise.resolve();
  const arrived: PushRows[] = [];
  return (rows?: PushRows) => {
    if (rows) {
      arrived.push(rows);
      savingRows = savingRows
        .then(() => saveRows(getSession, rows))
        .catch((err) => console.error("[prewarm]", err));
    }
    const rowsSaved = savingRows;
    fetching = fetching
      .then(async () => {
        await rowsSaved;
        return prewarmOnce(getSession, arrived);
      })
      .catch((err) => {
        console.error("[prewarm] failed:", err);
        return undefined;
      });
    return fetching;
  };
};

/** The file job's view of a run: a list that answered 200 counts as fresh. */
export const filesRunOf = ({
  session,
  stillSignedIn,
  attachments,
  startedAt,
}: PrewarmRun): FilesRun => ({
  session,
  stillSignedIn,
  rows: rowsOf(attachments),
  ...(attachments !== undefined && { fetchedAt: startedAt }),
});
