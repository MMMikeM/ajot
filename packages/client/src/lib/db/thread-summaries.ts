import { useCurrentUser } from "~/lib/auth/current-user";
import { useMessages, useThreadReads } from "~/lib/db/hooks";
import type { Message } from "~/lib/types";

/** `last` by when it was written, as the thread orders its bubbles. */
export type ThreadSummary = { count: number; unread: number; last: Message };

/**
 * Each conversation's size and what's in it you haven't read, worked out once for a whole list.
 * Unread is by when the server received each message, so one written offline and sent late
 * still counts.
 */
export const useThreadSummaries = () => {
  const me = useCurrentUser()?.id;
  const { data: messages = [] } = useMessages();
  const { data: reads = [] } = useThreadReads();
  const readUpTo = new Map(reads.map((read) => [read.id, read.readAt]));
  const summaries = new Map<string, ThreadSummary>();
  for (const message of messages) {
    const summary = summaries.get(message.taskId) ?? { count: 0, unread: 0, last: message };
    summary.count++;
    if (message.createdAt > summary.last.createdAt) summary.last = message;
    if (message.userId !== me && message.receivedAt > (readUpTo.get(message.taskId) ?? ""))
      summary.unread++;
    summaries.set(message.taskId, summary);
  }
  return summaries;
};
