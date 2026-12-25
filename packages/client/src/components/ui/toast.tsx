import {
  type CSSProperties,
  type RefObject,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Toast } from "@base-ui/react/toast";
import { X } from "lucide-react";
import { Button } from "~/components/ui/button";
import { UNDO_KEYS, pressUndo, toastManager, type ToastData } from "~/lib/undo-toast";
import { cn } from "~/lib/utils";

const DURATION = 5000;

type ToastObject = Toast.Root.ToastObject<ToastData>;

const subscribeVisibility = (onChange: () => void) => {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
};
const usePageHidden = () => useSyncExternalStore(subscribeVisibility, () => document.hidden);

/** Base UI pauses toast timers for exactly as long. */
const useWindowBlurred = () => {
  const [blurred, setBlurred] = useState(false);
  useEffect(() => {
    const onBlur = (e: FocusEvent) => {
      if (e.target === window) setBlurred(true);
    };
    const onFocus = (e: FocusEvent) => {
      if (e.target === window) setBlurred(false);
    };
    window.addEventListener("blur", onBlur, true);
    window.addEventListener("focus", onFocus, true);
    return () => {
      window.removeEventListener("blur", onBlur, true);
      window.removeEventListener("focus", onFocus, true);
    };
  }, []);
  return blurred;
};

/** The bar pauses whenever the toast's timer does. */
const countdownElapsed = (bar: HTMLElement | null) => {
  const time = bar?.getAnimations()[0]?.currentTime;
  return typeof time === "number" ? time : 0;
};

/**
 * A phone switching apps may only hide the page, without the window blur that pauses Base UI's
 * timers, and Base UI has no way to pause them from outside. So hiding the page takes the toast's
 * timeout away, which stops its timer, and showing it again gives back what the bar has left.
 */
const usePauseWhileHidden = (
  toast: ToastObject,
  duration: number,
  bar: RefObject<HTMLDivElement | null>,
) => {
  const { update, close } = Toast.useToastManager<ToastData>();
  const hidden = usePageHidden();
  const remaining = useRef<number | null>(null);
  useEffect(() => {
    if (duration <= 0) return;
    if (hidden) {
      remaining.current ??= duration - countdownElapsed(bar.current);
      update(toast.id, { timeout: 0 });
      return;
    }
    const left = remaining.current;
    if (left === null) return;
    // After Base UI handles the window focus that can come with showing the page: a timer
    // started before it knows the window is focused starts paused, and nothing would resume it
    const resume = window.setTimeout(() => {
      remaining.current = null;
      if (left > 0) update(toast.id, { timeout: left });
      else close(toast.id);
    });
    return () => window.clearTimeout(resume);
  }, [hidden, duration, toast.id, update, close, bar]);
  return hidden;
};

function ToastItem({ toast, windowBlurred }: { toast: ToastObject; windowBlurred: boolean }) {
  // The timeout it was added with: hiding the page sets it to 0 to stop the timer
  const [duration] = useState(() => toast.timeout ?? DURATION);
  const bar = useRef<HTMLDivElement>(null);
  const hidden = usePauseWhileHidden(toast, duration, bar);
  const away = hidden || windowBlurred;
  const named = toast.data?.named;
  const onUndo = toast.data?.onUndo;
  const action = toast.data?.action;
  return (
    <Toast.Root
      toast={toast}
      // Presence-only: handleDelete's view transition and keepOpenOnToastPress look it up
      data-toast-undo=""
      className={cn(
        "group/toast",
        "[--gap:0.75rem] [--peek:0.625rem]",
        "[--scale:calc(max(0,1-(var(--toast-index)*0.075)))] data-[expanded]:[--scale:1]",
        "[--height:var(--toast-frontmost-height,var(--toast-height))]",
        "absolute right-0 bottom-0 left-0 w-full origin-bottom select-none",
        "z-[calc(1000-var(--toast-index))]",
        // A toast behind keeps its own height and sits so its top peeks above the front one's,
        // then is clipped to the front one's height, so stacking never changes a toast's size
        "[--rest:calc((var(--scale)*var(--toast-height))-var(--height)-(var(--toast-index)*var(--peek)))]",
        // Hovered, tapped or focused, they fan out, so every Undo can be pressed: upwards, or down
        // over an open sheet, where they start near the top of the screen
        "[--down:0] [body:has([data-slot=drawer-content][data-open])_&]:[--down:1]",
        "[--fan:calc(var(--toast-offset-y)+var(--toast-index)*var(--gap))]",
        "data-[expanded]:[--rest:calc(var(--fan)*(2*var(--down)-1)+(var(--toast-height)-var(--height))*var(--down))]",
        "[--placed:translateX(var(--toast-swipe-movement-x))_translateY(calc(var(--toast-swipe-movement-y)+var(--rest)))_scale(var(--scale))]",
        "[transform:var(--placed)]",
        "[--behind:min(1,var(--toast-index))] data-[expanded]:[--behind:0]",
        "[clip-path:inset(-2rem_-2rem_calc((var(--toast-height)-var(--height))*var(--behind)-2rem*(1-var(--behind)))_-2rem)]",
        // Covers the gap to the next one, so a pointer crossing it doesn't fold them away
        "after:absolute after:top-full after:left-0 after:hidden after:h-[calc(var(--gap)+1px)] after:w-full after:content-[''] data-[expanded]:after:block",
        "rounded-lg border border-border bg-card shadow-lg",
        "data-[starting-style]:[transform:translateY(150%)]",
        "data-[ending-style]:opacity-0",
        "data-[limited]:opacity-0",
        "[&[data-ending-style]:not([data-expanded]):not([data-limited]):not([data-swipe-direction])]:[transform:translateY(150%)]",
        "data-[ending-style]:data-[swipe-direction=right]:[transform:translateX(calc(var(--toast-swipe-movement-x)+150%))_translateY(var(--rest))]",
        "data-[ending-style]:data-[swipe-direction=left]:[transform:translateX(calc(var(--toast-swipe-movement-x)-150%))_translateY(var(--rest))]",
        "data-[ending-style]:data-[swipe-direction=up]:[transform:translateY(calc(var(--toast-swipe-movement-y)+var(--rest)-150%))]",
        "data-[ending-style]:data-[swipe-direction=down]:[transform:translateY(calc(var(--toast-swipe-movement-y)+var(--rest)+150%))]",
        "[transition:transform_0.5s_cubic-bezier(0.22,1,0.36,1),opacity_0.5s,clip-path_0.5s_cubic-bezier(0.22,1,0.36,1)]",
        "motion-reduce:[transition:opacity_0.5s]",
        "motion-reduce:data-[starting-style]:[transform:var(--placed)] motion-reduce:data-[starting-style]:opacity-0",
        "motion-reduce:data-[ending-style]:[transform:var(--placed)]!",
      )}
    >
      <Toast.Content className="relative overflow-hidden rounded-[calc(var(--radius-lg)-1px)] py-2.5 pr-2.5 pl-4 touch:py-1.5">
        <div className="flex items-center gap-2 text-sm touch:min-h-11">
          {/* select-text: the invite fallback toast holds a link to copy */}
          <Toast.Title
            className={cn(
              "min-w-0 flex-1 [overflow-wrap:anywhere] text-hint select-text",
              named && "flex whitespace-pre",
            )}
          >
            {named && (
              <>
                {named.before}
                <bdi className="min-w-0 truncate">{named.name}</bdi>
                {/* Shrinks too, in proportion: a long ending can't squeeze the name out or run
                    under Undo on a narrow phone */}
                <span className="min-w-0 truncate">{named.after}</span>
              </>
            )}
          </Toast.Title>
          {onUndo && (
            <Toast.Action
              render={<Button variant="link" size="sm" className="px-2 touch:px-2" />}
              aria-keyshortcuts={UNDO_KEYS}
              onClick={() => pressUndo(toast.id, onUndo)}
            >
              Undo
            </Toast.Action>
          )}
          {action && (
            <Toast.Action
              render={<Button variant="link" size="sm" className="px-2 touch:px-2" />}
              onClick={() => {
                toastManager.close(toast.id);
                action.run();
              }}
            >
              {action.label}
            </Toast.Action>
          )}
          <Toast.Close render={<Button variant="subtle" size="xs" icon aria-label="Dismiss" />}>
            <X className="size-3.5" />
          </Toast.Close>
        </div>
        {/* Invisible rather than gone under reduced motion: it still measures the time left */}
        {duration > 0 && (
          <div
            ref={bar}
            data-away={away || undefined}
            className="absolute bottom-0 left-0 h-0.5 w-full origin-left animate-[toast-progress_var(--toast-duration)_linear_forwards] bg-primary/40 group-data-[expanded]/toast:[animation-play-state:paused] data-[away]:[animation-play-state:paused] motion-reduce:invisible"
            style={{ "--toast-duration": `${duration}ms` } as CSSProperties}
          />
        )}
      </Toast.Content>
    </Toast.Root>
  );
}

export const Toasts = () => {
  const { toasts } = Toast.useToastManager<ToastData>();
  const windowBlurred = useWindowBlurred();
  return toasts.map((toast) => (
    <ToastItem key={toast.id} toast={toast} windowBlurred={windowBlurred} />
  ));
};

export { Toast };
