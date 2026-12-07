import {
  changesNotification,
  mergeChanges,
  mergeSaid,
  messageNotification,
  type ChangeSummary,
  type MessagePayload,
  type ShownNotification,
} from "@newtab-todo/shared/push-payload";

/** Every notification shares this one when they're grouped, so each replaces the last. */
export const GROUP_TAG = "ajot";
/** Where the PWA's Settings saves the choice, for its worker to read on each push. */
export const GROUPED_KEY = "notifications-grouped";

/**
 * `renotify` alerts again when a notification replaces one with its tag. Chromium has it; TypeScript's
 * DOM types leave it out, and Firefox replaces without alerting.
 */
export type ReplacingOptions = NotificationOptions & { renotify?: boolean };

const SHOWN_LINES = 4;

export type Group = { entries: ShownNotification[] };

const lineOf = ({ title, body }: ShownNotification) =>
  title === "Ajot" ? body : `${title}: ${body}`;

// "Your lists were updated", from a server that didn't list the changes
const saysNothing = (entry: ShownNotification) => entry.tag === "changes" && !entry.changes;

/**
 * The one notification standing for everything not yet looked at: the newest first, one line per
 * thing it's about. "Your lists were updated" says nothing the others don't, so it only shows alone.
 */
export const addToGroup = (open: Group | undefined, shown: ShownNotification) => {
  const before = open?.entries ?? [];
  const entries =
    saysNothing(shown) && before.length > 0
      ? before
      : [shown, ...before.filter((entry) => entry.tag !== shown.tag && !saysNothing(entry))];
  const [only] = entries.length === 1 ? entries : [];
  const hidden = entries.length - SHOWN_LINES;
  return {
    title: only?.title ?? `${entries.length} updates`,
    body:
      only?.body ??
      [
        ...entries.slice(0, SHOWN_LINES).map(lineOf),
        ...(hidden > 0 ? [`and ${hidden} more`] : []),
      ].join("\n"),
    url: only?.url ?? "/",
    group: { entries } satisfies Group,
  };
};

type ShownData =
  | {
      changes?: ChangeSummary;
      thread?: MessagePayload;
      group?: Group;
    }
  | null
  | undefined;

const entriesOf = (data: ShownData): ShownNotification[] =>
  data?.group?.entries ?? (data ? [data as ShownNotification] : []);

/**
 * What replaces a notification showing, adding to what that one said: a "changes" lists what the
 * one before did too, and a message quotes the ones before it on the same task. `open` is the
 * data of every notification showing, grouped or not.
 */
export const withEarlierShown = (shown: ShownNotification, open: readonly unknown[]) => {
  const earlier = (open as ShownData[]).flatMap(entriesOf);
  if (shown.thread) {
    const { taskId, said } = shown.thread;
    const before = earlier.find((entry) => entry.thread?.taskId === taskId)?.thread;
    return before
      ? messageNotification({ ...shown.thread, said: mergeSaid(before.said, said) })
      : shown;
  }
  if (!shown.changes) return shown;
  const before = earlier.find((entry) => entry.changes)?.changes;
  return before ? changesNotification(mergeChanges(before, shown.changes)) : shown;
};
