import { getSignedInUserId } from "~/lib/auth/current-user";
import { subscribeSignedIn } from "~/lib/auth/signed-in";
import { refusalText, refusedEdit, type EditedRow, type RefusedEdit } from "~/lib/db/refusal-text";
import { withLock } from "~/lib/locks";
import { toastManager } from "~/lib/undo-toast";

const PREFIX = "refused-edit:";
const TELLING = "refused-edits";
const claimLock = (id: string) => `refusal-claimed:${id}`;

// A queue sent once back online can have several refused in a row
const GATHER_MS = 400;

/** Kept in localStorage until a page on screen tells it: the tab that sends an edit may be hidden. */
type Untold = RefusedEdit & { accountId: string | null; at: number };

const claimedHere = new Set<string>();

/** Until `settled`, this page tells the person itself if the server refuses the edit. */
export const claimRefusal = (id: string, settled: Promise<void>) => {
  claimedHere.add(id);
  const released = settled.finally(() => claimedHere.delete(id));
  // A lock because another tab may send the edit, and the claim must go when this page does
  withLock(claimLock(id), () => released).catch(console.error);
};

const isClaimed = async (id: string) => {
  if (claimedHere.has(id)) return true;
  if (!navigator.locks) return false;
  const { held = [] } = await navigator.locks.query();
  return held.some(({ name }) => name === claimLock(id));
};

const takeUntold = () => {
  const accountId = getSignedInUserId();
  const mine = Object.keys(localStorage)
    .filter((key) => key.startsWith(PREFIX))
    .map((key) => ({ key, edit: JSON.parse(localStorage.getItem(key)!) as Untold }))
    .filter(({ edit }) => edit.accountId === accountId);
  for (const { key } of mine) localStorage.removeItem(key);
  return mine.map(({ edit }) => edit).sort((a, b) => a.at - b.at);
};

let onScreen: { id: string; accountId: string | null; edits: RefusedEdit[] } | undefined;

const show = (edits: RefusedEdit[]) => {
  if (edits.length === 0) return;
  const all = [...(onScreen?.edits ?? []), ...edits];
  if (onScreen) toastManager.close(onScreen.id);
  const id = crypto.randomUUID();
  onScreen = { id, accountId: getSignedInUserId(), edits: all };
  toastManager.add({
    id,
    title: refusalText(all),
    timeout: 8000,
    data: {},
    onClose: () => {
      if (onScreen?.id === id) onScreen = undefined;
    },
  });
};

let gathering: ReturnType<typeof setTimeout> | undefined;

const tellSoon = () => {
  clearTimeout(gathering);
  gathering = setTimeout(() => {
    if (document.visibilityState !== "visible") return;
    // Two windows side by side are both on screen, and one tells
    withLock(TELLING, async () => show(takeUntold())).catch(console.error);
  }, GATHER_MS);
};

/**
 * Has one page tell the person, now or when one is next on screen, unless a page claimed the edit.
 * Never rejects: the edit would then be sent again rather than dropped.
 */
export const tellRefusal = async (
  edit: { id: string; mutationFnName: string; mutations: EditedRow[] },
  accountId: string | null,
  reason: string,
) => {
  try {
    const refused = refusedEdit(edit.mutationFnName, edit.mutations, reason);
    if (!refused) return;
    // The page that claimed it says nothing once someone else has signed in
    if (accountId === getSignedInUserId() && (await isClaimed(edit.id))) return;
    const untold: Untold = { ...refused, accountId, at: Date.now() };
    localStorage.setItem(`${PREFIX}${edit.id}`, JSON.stringify(untold));
    tellSoon();
  } catch (err) {
    console.error(`[outbox] couldn't tell that edit ${edit.id} was refused:`, err);
  }
};

if (typeof window !== "undefined") {
  window.addEventListener("storage", ({ key, newValue }) => {
    if (key?.startsWith(PREFIX) && newValue) tellSoon();
  });
  document.addEventListener("visibilitychange", tellSoon);
  subscribeSignedIn(() => {
    if (onScreen && onScreen.accountId !== getSignedInUserId()) toastManager.close(onScreen.id);
    tellSoon();
  });
  tellSoon();
}
