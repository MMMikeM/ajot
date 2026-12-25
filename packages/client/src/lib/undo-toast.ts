import { useEffect } from "react";
import { Toast } from "@base-ui/react/toast";

/**
 * A title naming what Undo brings back: `name` is cut short to keep the toast on one line, so the
 * words around it, which say what happened, always show.
 */
export type NamedTitle = { before: string; name: string; after?: string };

export type ToastAction = { label: string; run: () => void };

export type ToastData = { onUndo?: () => void; action?: ToastAction; named?: NamedTitle };

type ToastManager = ReturnType<typeof Toast.createToastManager<ToastData>>;

/**
 * Base UI sends a toast only to a provider already listening, and drops it otherwise, as it would
 * one from a page that loads straight into an action, like the share target. Held until it listens.
 */
const holdUntilListening = (manager: ToastManager): ToastManager => {
  let held: Parameters<ToastManager["add"]>[0][] | undefined = [];
  return {
    ...manager,
    " subscribe": (listener) => {
      const unsubscribe = manager[" subscribe"](listener);
      const early = held;
      held = undefined;
      for (const options of early ?? []) manager.add(options);
      return unsubscribe;
    },
    add: (options) => {
      if (!held) return manager.add(options);
      const id = options.id ?? crypto.randomUUID();
      held.push({ ...options, id });
      return id;
    },
  };
};

export const toastManager = holdUntilListening(Toast.createToastManager<ToastData>());

// A thumb has further to travel to the toast than a pointer, and nothing to hover it with
const actionWindowMs = () => (matchMedia("(pointer: coarse)").matches ? 8000 : 5000);

const fullTitle = ({ before, name, after = "" }: NamedTitle) => `${before}${name}${after}`;

const pushWithButton = (title: string | NamedTitle, data: ToastData) => {
  const isText = typeof title === "string";
  return toastManager.add({
    title: isText ? title : fullTitle(title),
    timeout: actionWindowMs(),
    data: { ...data, named: isText ? undefined : title },
  });
};

export const pushUndoToast = (title: string | NamedTitle, onUndo: () => void) =>
  pushWithButton(title, { onUndo });

export const pushActionToast = (title: string | NamedTitle, action: ToastAction) =>
  pushWithButton(title, { action });

/** The sheet it was changed in may have closed by the time the server answers, so a toast says it. */
export const tellRefused = (outcome: string) => (err: unknown) => {
  const reason = err instanceof Error && err.message ? err.message : "Try again.";
  toastManager.add({ title: `${outcome} ${reason}`, priority: "high", timeout: 8000, data: {} });
};

export const quoted = (name: string, after: string, before = ""): NamedTitle => ({
  before: `${before}“`,
  name: name.split("\n", 1)[0],
  after: `”${after}`,
});

export const UNDO_KEYS = "Control+Z Meta+Z";

const undone = new WeakSet<() => void>();

/**
 * The button stays pressable while the toast animates out, and a second restore would re-insert
 * rows that are already back.
 */
export const pressUndo = (id: string, onUndo: () => void) => {
  toastManager.close(id);
  if (undone.has(onUndo)) return;
  undone.add(onUndo);
  onUndo();
};

/**
 * An open sheet traps Tab, so this is how the keyboard reaches Undo without leaving the sheet. A
 * field keeps its own text undo, except the capture input while it's empty, which is focused on
 * every new tab.
 */
export function UndoShortcut() {
  const { toasts } = Toast.useToastManager<ToastData>();
  useEffect(() => {
    const newest = toasts.find((t) => t.data?.onUndo && t.transitionStatus !== "ending");
    const onUndo = newest?.data?.onUndo;
    if (!newest || !onUndo) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "z" || !(e.metaKey || e.ctrlKey)) return;
      if (e.shiftKey || e.altKey || e.defaultPrevented) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      const field = target?.closest<HTMLInputElement>(
        "input, textarea, select, [contenteditable='true']",
      );
      if (field && !(field.id === "add-task-input" && !field.value)) return;
      e.preventDefault();
      pressUndo(newest.id, onUndo);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [toasts]);
  return null;
}
