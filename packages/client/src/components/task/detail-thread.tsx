import { useEffect, useRef } from "react";
import { ArrowUp, CornerUpLeft, Trash2 } from "lucide-react";
import type { Message, Task } from "~/lib/types";
import {
  addMessage,
  deleteMessage,
  editMessage,
  markThreadRead,
  useMessages,
} from "~/lib/db/hooks";
import { messagesCollection } from "~/lib/db/collections";
import { onRefused } from "~/lib/db/offline";
import { useCurrentUser } from "~/lib/auth/current-user";
import { useDraft } from "~/lib/hooks/use-draft";
import { Textarea } from "~/components/ui/field";
import { Button } from "~/components/ui/button";
import { MAX_TEXT } from "@newtab-todo/shared/field-limits";
import { InitialsAvatar } from "~/components/ui/initials-avatar";
import { formatWritten } from "~/lib/dates";
import { firstName } from "~/lib/people";
import { autoGrow } from "~/lib/auto-grow";
import { AddRow } from "~/components/task/detail-row";
import { SectionHeading, useInlineEdit } from "~/components/task/detail-items";
import { pushActionToast, pushUndoToast, quoted } from "~/lib/undo-toast";
import { cn } from "~/lib/utils";
import { useSheetOpen, useSheetSettled } from "~/components/ui/drawer";
import { closeThreadShown } from "~/lib/sync/register-sw";

const listed = (names: string[]) => {
  if (names.length <= 3) return names.join(", ").replace(/, ([^,]*)$/, " and $1");
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} others`;
};

export type ThreadPeople = {
  /** Everyone else who can see the task */
  others: { id: string; name: string }[];
  /** The shared list it's in, which names the conversation instead of its people */
  listName?: string;
};

/** Who the conversation is with, or undefined when no one else can see the task. */
const withWhom = ({ others, listName }: ThreadPeople) => {
  if (others.length === 0) return undefined;
  if (listName) return listName;
  const names = others.map((person) => firstName(person.name));
  return { heading: listed(names), short: names.length > 3 ? "everyone" : listed(names) };
};

const useThread = (taskId: string) => {
  const { data = [] } = useMessages();
  return data
    .filter((message) => message.taskId === taskId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
};

const sendFailed = (content: string) => (err: unknown) => {
  const reason = err instanceof Error && err.message ? err.message : "Try again.";
  pushActionToast(quoted(content, ` wasn't sent. ${reason}`), {
    label: "Copy",
    run: () => void navigator.clipboard.writeText(content).catch(console.error),
  });
};

// Messages a few minutes apart from one person read as one turn: one face, one time
const SAME_TURN_MS = 5 * 60_000;

const sameTurn = (a: Message | undefined, b: Message | undefined) =>
  !!a &&
  !!b &&
  a.userId === b.userId &&
  Math.abs(Date.parse(b.createdAt) - Date.parse(a.createdAt)) < SAME_TURN_MS;

const isSending = (message: Message) =>
  "$hasPendingWrites" in message && message.$hasPendingWrites === true;

type Placed = { first: boolean; last: boolean };

/** The corners where a turn's bubbles meet tighten, so the turn reads as one. */
const corners = (mine: boolean, { first, last }: Placed) =>
  mine
    ? cn(!first && "rounded-tr-md", !last && "rounded-br-md")
    : cn(!first && "rounded-tl-md", !last && "rounded-bl-md");

const Bubble = ({
  message,
  mine,
  placed,
  showName,
}: {
  message: Message;
  mine: boolean;
  placed: Placed;
  showName: boolean;
}) => {
  const { editing, start, field } = useInlineEdit({
    saved: message.content,
    save: (content) => onRefused(editMessage(message.id, content), sendFailed(content)),
    isThere: () => messagesCollection.has(message.id),
  });
  const sending = isSending(message);
  const footer = [
    sending ? "Sending" : placed.last ? formatWritten(message.createdAt) : undefined,
    message.editedAt && !sending ? "edited" : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
  const shape = cn(
    "max-w-4/5 rounded-2xl px-3.5 py-2 text-left text-sm wrap-anywhere whitespace-pre-wrap touch:text-base",
    mine ? "bg-primary-subtle text-foreground" : "bg-muted text-foreground",
    corners(mine, placed),
  );

  return (
    <div className={cn("flex flex-col gap-1", !placed.first && "-mt-1")}>
      <div className={cn("flex items-end gap-2", mine && "flex-row-reverse")}>
        {!mine && (
          <span className="w-5.5 shrink-0">
            {placed.last && <InitialsAvatar name={message.user.name} userId={message.userId} />}
          </span>
        )}
        <div
          className={cn("flex min-w-0 flex-1 flex-col gap-1", mine ? "items-end" : "items-start")}
        >
          {showName && placed.first && (
            <span className="px-3.5 text-xs text-hint">{firstName(message.user.name)}</span>
          )}
          {editing ? (
            <div className="flex w-full items-end gap-2">
              <Textarea
                aria-label="Edit message"
                {...field}
                ref={autoGrow}
                onInput={(e) => autoGrow(e.currentTarget)}
                maxLength={MAX_TEXT}
                // eslint-disable-next-line jsx-a11y/no-autofocus -- inline edit, user just tapped
                autoFocus
                rows={1}
                className="py-2"
              />
              <Button
                variant="subtle"
                intent="destructive"
                size="sm"
                icon
                aria-label="Delete message"
                title="Delete message"
                // Before the field's blur, which would save it first
                onPointerDown={(e) => e.preventDefault()}
                onClick={() =>
                  pushUndoToast(
                    quoted(message.content, " deleted", "Message "),
                    deleteMessage(message.id),
                  )
                }
              >
                <Trash2 />
              </Button>
            </div>
          ) : mine ? (
            <button
              type="button"
              dir="auto"
              aria-label={`Edit your message: ${message.content}`}
              onClick={start}
              className={cn(
                shape,
                "cursor-text outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              )}
            >
              {message.content}
            </button>
          ) : (
            <p dir="auto" className={shape}>
              {message.content}
            </p>
          )}
        </div>
      </div>
      {footer && (
        <span
          className={cn(
            "px-3.5 text-xs",
            // Under the bubble, past the face's column
            mine ? "self-end" : "ml-7.5",
            sending ? "text-pending" : "text-hint",
          )}
        >
          {footer}
        </span>
      )}
    </div>
  );
};

/** A task's conversation, shown once someone else can see it or someone has written in it. */
export const Thread = ({
  task,
  people,
  openAtEnd = false,
}: {
  task: Task;
  people: ThreadPeople;
  /** Opened from a message's notification, so the newest is what shows */
  openAtEnd?: boolean;
}) => {
  const me = useCurrentUser();
  const messages = useThread(task.id);
  const endRef = useRef<HTMLDivElement>(null);
  const count = messages.length;
  const lastIsMine = messages.at(-1)?.userId === me?.id;
  const open = useSheetOpen();
  useEffect(() => {
    if (open) closeThreadShown(task.id);
  }, [open, task.id, count]);

  // Read once it's on screen; a sheet left open in a hidden tab, or sliding away, reads nothing new
  const seenUpTo = messages
    .filter((message) => !isSending(message))
    .reduce((latest, message) => (message.receivedAt > latest ? message.receivedAt : latest), "");
  useEffect(() => {
    if (!open || !seenUpTo) return;
    const read = () => {
      if (document.visibilityState === "visible") markThreadRead(task.id, seenUpTo);
    };
    read();
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, [open, task.id, seenUpTo]);

  // What you've just sent comes into view above the composer, as in any chat
  useEffect(() => {
    if (lastIsMine) endRef.current?.scrollIntoView({ block: "nearest" });
  }, [count, lastIsMine]);

  // Once the sheet settles: opening sets its own scroll, at the top
  const settled = useSheetSettled();
  const arrived = useRef(false);
  useEffect(() => {
    if (!openAtEnd || !settled || arrived.current || count === 0) return;
    arrived.current = true;
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [count, openAtEnd, settled]);

  const whom = withWhom(people);
  if (!me || (!whom && count === 0)) return null;
  const heading = typeof whom === "string" ? whom : whom?.heading;
  const showNames = people.others.length > 1;

  return (
    <section aria-label="Conversation" className="flex min-w-0 flex-col">
      <SectionHeading>{heading ? `With ${heading}` : "Conversation"}</SectionHeading>
      <div className="flex flex-col gap-3 pt-1">
        {messages.map((message, i) => {
          const mine = message.userId === me.id;
          const placed = {
            first: !sameTurn(messages[i - 1], message),
            last: !sameTurn(message, messages[i + 1]),
          };
          return (
            <Bubble
              key={message.id}
              message={message}
              mine={mine}
              placed={placed}
              showName={showNames && !mine}
            />
          );
        })}
      </div>
      <div ref={endRef} />
    </section>
  );
};

/**
 * Pinned to the foot of the sheet while it scrolls, so a reply is always in reach; only on a task
 * someone else can see.
 */
export const Composer = ({ task, people }: { task: Task; people: ThreadPeople }) => {
  const me = useCurrentUser();
  const [value, setValue] = useDraft("message", task.id);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const whom = withWhom(people);
  if (!me || !whom) return null;
  const label = `Message ${typeof whom === "string" ? whom : whom.short}`;

  const send = () => {
    const content = value.trim();
    if (!content) return;
    onRefused(
      addMessage({ taskId: task.id, content, user: { id: me.id, name: me.name } }),
      sendFailed(content),
    );
    setValue("");
    requestAnimationFrame(() => autoGrow(fieldRef.current));
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      className={cn(
        "sticky bottom-0 z-10 mx-auto flex w-full max-w-2xl items-end gap-2 bg-popover px-6 pt-2 touch:px-5",
        "pb-[max(0.75rem,env(safe-area-inset-bottom))]",
        // The thread scrolls under it, fading out rather than cut by a rule
        "before:pointer-events-none before:absolute before:inset-x-0 before:-top-4 before:h-4 before:bg-linear-to-t before:from-popover",
      )}
    >
      <Textarea
        ref={(el) => {
          fieldRef.current = el;
          autoGrow(el);
        }}
        aria-label={label}
        placeholder={`${label}…`}
        value={value}
        data-unsent={value !== "" || undefined}
        onChange={(e) => {
          setValue(e.target.value);
          autoGrow(e.target);
        }}
        onKeyDown={(e) => {
          // Shift+Enter starts a new line; a phone's Return sends, as its key says
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          send();
        }}
        maxLength={MAX_TEXT}
        enterKeyHint="send"
        rows={1}
        className="max-h-40 min-h-9 py-2 touch:min-h-11"
      />
      <Button type="submit" size="sm" icon aria-label="Send" disabled={!value.trim()}>
        <ArrowUp />
      </Button>
    </form>
  );
};

/** A subtask's people are its task's, so its conversation is there too. */
export const ParentThreadLink = ({ parent, onOpen }: { parent: Task; onOpen: () => void }) => (
  <AddRow icon={<CornerUpLeft />} onClick={onOpen}>
    Talk about it on “{parent.title}”
  </AddRow>
);
