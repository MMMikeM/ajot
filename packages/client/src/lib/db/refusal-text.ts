import { cutTo } from "@newtab-todo/shared/field-limits";
import { listNames } from "~/lib/utils";

type Row = { title: string; name: string; content: string; contactUser: { name: string } };

/** What a queued edit changed, as much of it as names it to a person. */
export type EditedRow = {
  type: "insert" | "update" | "delete";
  original: object;
  modified: object;
  collection: { id: string };
};

export type RefusedEdit = {
  /** What it was to, as the screen shows it once the edit is gone. */
  name: string;
  outcome: string;
  reason: string;
};

// A title may run to 1,000 characters, and the toast wraps rather than cutting its words short
const NAME_SHOWN = 60;

const quoted = (text: string) => {
  const [line] = text.split("\n", 1);
  return line.length > NAME_SHOWN ? `“${cutTo(line, NAME_SHOWN).trimEnd()}…”` : `“${line}”`;
};

const nameOf = ({ type, original, modified, collection }: EditedRow) => {
  const row = (type === "update" ? original : modified) as Row;
  if (collection.id === "contacts") return row.contactUser.name;
  if (collection.id === "categories" || collection.id === "attachments") return quoted(row.name);
  return quoted(collection.id === "messages" ? row.content : row.title);
};

const KINDS: Record<string, string> = { notes: "the note ", messages: "the message " };

const LIST_SHARING = ["shareList", "leaveList", "restoreListMember"];

const outcomeOf = (mutationFnName: string, edit: EditedRow, name: string) => {
  const { type, collection } = edit;
  if (LIST_SHARING.includes(mutationFnName))
    return type === "delete"
      ? `Couldn't leave ${name}.`
      : `Couldn't change who ${name} is shared with.`;
  const it = `${KINDS[collection.id] ?? ""}${name}`;
  if (type === "update") return `Your change to ${it} wasn't saved.`;
  if (type === "delete")
    return collection.id === "contacts" ? `Couldn't remove ${it}.` : `Couldn't delete ${it}.`;
  if (mutationFnName.startsWith("restore")) return `Couldn't bring back ${it}.`;
  return collection.id === "messages" ? `Your message ${name} wasn't sent.` : `Couldn't add ${it}.`;
};

/** Undefined for how far a conversation was read, which nobody knows they changed. */
export const refusedEdit = (
  mutationFnName: string,
  edited: EditedRow[],
  reason: string,
): RefusedEdit | undefined => {
  // Deleting a list or bringing it back changes its tasks too
  const edit = edited.find(({ collection }) => collection.id === "categories") ?? edited[0];
  if (!edit || edit.collection.id === "threadReads") return;
  const name = nameOf(edit);
  return {
    name,
    outcome: outcomeOf(mutationFnName, edit, name),
    reason: reason || "Try again.",
  };
};

const NAMES_LISTED = 3;

/** One message for all of them, so a queue refused in a row doesn't bury the screen. */
export const refusalText = (refused: RefusedEdit[]) => {
  const [{ outcome, reason }] = refused;
  if (refused.length === 1) return `${outcome} ${reason}`;
  const names = [...new Set(refused.map((edit) => edit.name))];
  if (names.length === 1) {
    const sameReason = refused.every((edit) => edit.reason === reason);
    return `${refused.length} changes to ${names[0]} weren't saved.${sameReason ? ` ${reason}` : ""}`;
  }
  const listed =
    names.length > NAMES_LISTED ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
  return `${refused.length} changes weren't saved: ${listNames.format(listed)}.`;
};
