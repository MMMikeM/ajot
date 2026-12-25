import type { QueryClient } from "@tanstack/react-query";
import { markStartup } from "~/lib/startup-timing";
import { getAuthToken } from "~/lib/auth/token";
import { getSignedInUserId } from "~/lib/auth/current-user";
import { OWNER_KEY, openSnapshotDb, readSnapshot, writeListsFor } from "~/lib/snapshot-store";

const SAVE_DELAY_MS = 200;

/** Null when signed out, empty for a session from before the user was kept with the token. */
const currentAccount = () => (getAuthToken() ? (getSignedInUserId() ?? "") : null);
type Account = ReturnType<typeof currentAccount>;

/** Seeds the cache from the saved lists, then saves each list again whenever its query changes. */
export const restoreSnapshot = async (queryClient: QueryClient, keys: readonly string[]) => {
  const db = await openSnapshotDb();
  markStartup("snapshot-opened");
  // A tab still running an older deploy would otherwise block a newer one's upgrade; the newer
  // tab saves from then on
  let closed = false;
  db.onversionchange = () => {
    closed = true;
    db.close();
  };
  const saved = await readSnapshot(db, [...keys, OWNER_KEY]);
  const account = getSignedInUserId();
  const owner = saved.get(OWNER_KEY);
  if (getAuthToken() && (owner === undefined || account === null || owner === account))
    for (const key of keys) if (saved.has(key)) queryClient.setQueryData([key], saved.get(key));

  let savedFor = saved.size === 0 ? null : owner;
  const fetchedFor = new Map<string, Account>(keys.map((key) => [key, currentAccount()]));
  const pending = new Map<
    string,
    { timer: ReturnType<typeof setTimeout>; data: unknown; account: Account }
  >();
  const save = (keysDue: readonly string[]) => {
    const now = currentAccount();
    const lists = keysDue.flatMap((key) => {
      const entry = pending.get(key);
      if (!entry) return [];
      clearTimeout(entry.timer);
      pending.delete(key);
      // Another account's by now: signing out clears what was saved, and this would put it back
      if (entry.account !== now) return [];
      // Signed out, there's nothing of the server's to keep
      return [[key, now === null ? undefined : entry.data] as const];
    });
    if (closed || lists.length === 0) return;
    const listsOwner = now || undefined;
    writeListsFor(db, { lists, owner: listsOwner, savedFor }).then(() => {
      savedFor = listsOwner;
    }, console.error);
  };

  queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== "updated") return;
    const { action, query } = event;
    // A fetch reports `success`. @tanstack/query-db-collection writes live events and accepted
    // edits into the cache with `query.setState`, which reports `setState`.
    if (action.type !== "success" && action.type !== "setState") return;
    const [key, ...rest] = query.queryKey;
    if (rest.length > 0 || typeof key !== "string" || !keys.includes(key)) return;
    const { data } = query.state;
    // A reset also reports `setState`, and saving its undefined would delete the saved list
    if (data === undefined) return;
    // The rows an event or an edit changes are still the ones fetched for whoever was signed in then
    if (action.type === "success" && !action.manual) fetchedFor.set(key, currentAccount());
    const account = fetchedFor.get(key) ?? null;
    clearTimeout(pending.get(key)?.timer);
    pending.set(key, { timer: setTimeout(() => save([key]), SAVE_DELAY_MS), data, account });
  });

  // A page hidden or closed within the delay would otherwise never save its last change
  const saveAll = () => save([...pending.keys()]);
  addEventListener("pagehide", saveAll);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") saveAll();
  });
};
