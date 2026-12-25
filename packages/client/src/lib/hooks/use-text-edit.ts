import { useEffect, useEffectEvent, useRef, useState, type FocusEvent } from "react";

type TextEdit = {
  /** The text as the row has it now */
  saved: string;
  save: (text: string) => void;
  /** False once the row is deleted, which also closes its field */
  isThere: () => boolean;
  /** Clearing the text is an edit too; otherwise empty text is never saved */
  mayBeEmpty?: boolean;
};

/**
 * Text edited in place. What's typed is saved when the field is left, when it closes with its sheet,
 * and when the page is hidden, which can be the last a page hears before it's gone. Hiding the page
 * isn't leaving the field, so it stays open.
 *
 * Only typing is an edit: a field left as it was saves nothing, and shows what another device writes
 * meanwhile, so typing goes on top of that. Once something is typed, it's kept over the other
 * device's text.
 */
export const useTextEdit = ({ saved, save, isThere, mayBeEmpty = false }: TextEdit) => {
  const [draft, setDraft] = useState<string | null>(null);
  const editing = draft !== null;
  /** What the field held when it last agreed with the row */
  const agreed = useRef("");
  /** What was saved while the field stayed open, and the text that replaced, for `cancel` */
  const savedMeanwhile = useRef<{ text: string; over: string } | null>(null);

  const saveTyped = () => {
    if (draft === null || draft === agreed.current) return;
    const text = draft.trim();
    if ((!text && !mayBeEmpty) || !isThere()) return;
    agreed.current = draft;
    if (text === saved) return;
    save(text);
    const earlier = savedMeanwhile.current;
    savedMeanwhile.current = { text, over: earlier?.text === saved ? earlier.over : saved };
  };

  const start = (from = saved) => {
    agreed.current = from;
    savedMeanwhile.current = null;
    setDraft(from);
  };

  const finish = () => {
    saveTyped();
    setDraft(null);
  };

  /** Puts back the text from before the edit, unless another device has changed it since. */
  const cancel = () => {
    const mine = savedMeanwhile.current;
    if (mine?.text === saved && isThere()) save(mine.over);
    agreed.current = draft ?? "";
    setDraft(null);
  };

  // Also called when its window gets the focus back, with the field still open
  const onFocus = () => {
    if (!editing) start();
  };

  const onBlur = (e: FocusEvent<HTMLElement>) => {
    // Still the page's focused element: only its window lost the focus, and it gets it back
    if (document.activeElement === e.currentTarget) saveTyped();
    else finish();
  };

  const showNewer = useEffectEvent(() => {
    if (draft === null || draft !== agreed.current || draft.trim() === saved) return;
    agreed.current = saved;
    setDraft(saved);
  });
  useEffect(() => showNewer(), [saved]);

  const keepTyped = useEffectEvent(saveTyped);
  useEffect(() => {
    if (!editing) return;
    const onPageHide = () => keepTyped();
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") keepTyped();
    };
    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      // Removed while being edited, a field gets no blur
      keepTyped();
    };
  }, [editing]);

  return {
    editing,
    text: draft ?? saved,
    setText: setDraft,
    start,
    finish,
    cancel,
    onFocus,
    onBlur,
  };
};
