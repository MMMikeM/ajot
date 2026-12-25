import { useEffect, useEffectEvent } from "react";
import { useRouter } from "@tanstack/react-router";

const SHEET = "ajot-sheet";
// Taking the entry off makes the router render the page again, which stalls the first frames of
// the closing slide; so it waits until the sheet has gone
const CLOSE_MS = 300;
let pendingBack: ReturnType<typeof setTimeout> | undefined;
// Bottom first: one can open over another, as a list's Share does over the phone's lists
const openSheets: object[] = [];

/**
 * Back (Android's button or gesture) closes an open sheet rather than leaving the page. A sheet
 * that isn't a route of its own gets a history entry while it's open: back pops it and closes the
 * sheet, and closing it another way takes the entry off again. A sheet that navigates elsewhere
 * should replace its entry, so back from there lands on the page, not on a closed sheet.
 */
export const useBackToClose = (open: boolean, close: () => void) => {
  const router = useRouter();
  const onBack = useEffectEvent(close);
  useEffect(() => {
    if (!open) return;
    const history = router.history;
    const sheetEntries = () =>
      Number((history.location.state as Record<string, unknown>)[SHEET] ?? 0);
    // Reopened before the last close took its entry off: that entry serves this one too
    const reusable = pendingBack !== undefined && sheetEntries() > openSheets.length;
    clearTimeout(pendingBack);
    pendingBack = undefined;
    if (!reusable)
      history.push(history.location.href, {
        ...history.location.state,
        [SHEET]: sheetEntries() + 1,
      });
    const sheet = {};
    openSheets.push(sheet);
    const unsubscribe = history.subscribe(() => {
      if (openSheets.indexOf(sheet) >= sheetEntries()) onBack();
    });
    return () => {
      unsubscribe();
      openSheets.splice(openSheets.indexOf(sheet), 1);
      if (sheetEntries() <= openSheets.length) return;
      pendingBack = setTimeout(() => {
        pendingBack = undefined;
        if (sheetEntries() > openSheets.length) history.back();
      }, CLOSE_MS);
    };
  }, [open, router]);
};
