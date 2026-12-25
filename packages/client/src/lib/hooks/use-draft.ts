import { useSyncExternalStore } from "react";
import { useOptimisticUserId } from "~/lib/auth/current-user";

const PREFIX = "ajot-draft:";

// Over what's stored, so typing goes on when storage is full
const typed = new Map<string, string>();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const read = (key: string) => typed.get(key) ?? localStorage.getItem(key) ?? "";

const write = (key: string, text: string) => {
  typed.set(key, text);
  try {
    if (text) localStorage.setItem(key, text);
    else localStorage.removeItem(key);
  } catch (err) {
    console.warn("[draft] couldn't keep what's typed:", err);
  }
  listeners.forEach((listener) => listener());
};

// Typed or sent in another tab
if (typeof window !== "undefined")
  window.addEventListener("storage", ({ key }) => {
    if (!key?.startsWith(PREFIX)) return;
    typed.delete(key);
    listeners.forEach((listener) => listener());
  });

/**
 * Text typed for a task but not yet added or sent, kept on this device as it's typed and put back
 * when its field next opens, for the account that typed it. Empty text forgets it.
 */
export const useDraft = (kind: "message" | "note" | "subtask", taskId: string) => {
  const key = `${PREFIX}${useOptimisticUserId()}:${kind}:${taskId}`;
  const text = useSyncExternalStore(subscribe, () => read(key));
  return [text, (next: string) => write(key, next)] as const;
};
