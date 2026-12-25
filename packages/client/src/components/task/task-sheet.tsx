import {
  Suspense,
  lazy,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  CatchBoundary,
  ErrorComponent,
  useLocation,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { useIsFetching } from "@tanstack/react-query";
import { useTasks } from "~/lib/db/hooks";
import { isFirstPage } from "~/lib/hooks/use-leave-guard";
import { rememberFocus } from "~/components/task/focus-handoff";

// Lazy-load: keeps the detail sheet out of the main bundle
// Prefetched on route load so the first open doesn't wait. Offline without a cached chunk the
// prefetch fails, so opening a task loads it again rather than replaying that failure.
const loadTaskDetail = () => import("~/components/task/detail");
const prefetchedTaskDetail = loadTaskDetail();
prefetchedTaskDetail.catch(() => {});
const TaskDetail = lazy(() => prefetchedTaskDetail.catch(loadTaskDetail));

/** The page the sheet opens over: a person's is named by their user id */
type Page = "/" | "/search" | { person: string };

const pathOver = (page: Page) => {
  if (typeof page !== "string") return `/people/${page.person}/task/`;
  return page === "/" ? "/task/" : "/search/task/";
};

type OpenTask = { entry: string; taskId: string; at?: "conversation" };

/**
 * The task the address opens over `page`. From the location, not the route's match: a match is
 * rendered later, in a transition, so the two briefly disagree about which task is open.
 */
const useOpenTask = (page: Page): OpenTask | undefined => {
  const { pathname, search, state } = useLocation();
  const path = pathOver(page);
  if (!pathname.startsWith(path)) return undefined;
  return { entry: state.__TSR_key!, taskId: pathname.slice(path.length), at: search.at };
};

/**
 * Hands the focus back as the sheet starts to close. Base UI does so only once it has gone, and
 * until then the arrow keys and typing would go to a sheet on its way out.
 */
const useReturnFocus = (open: boolean) => {
  const giveBack = useRef<() => void>(undefined);
  useLayoutEffect(() => {
    if (open) {
      giveBack.current = rememberFocus();
      return;
    }
    const focused = document.activeElement;
    if (!(focused instanceof HTMLElement) || !focused.closest('[data-slot="drawer-content"]'))
      return;
    // Even with nowhere to give it back to, leaving a field saves what was typed in it
    focused.blur();
    giveBack.current?.();
  }, [open]);
};

/**
 * Closes when the address changes, and stays until it has slid away: Back changes the address by
 * itself, so a sheet inside the task's own route would be gone before it could move. Rendered by
 * the page's layout, which stays.
 */
export function TaskSheet({ page }: { page: Page }) {
  const router = useRouter();
  const navigate = useNavigate();
  const current = useOpenTask(page);
  const [shown, setShown] = useState(current);
  if (current && current.entry !== shown?.entry) setShown(current);
  // Set before going back, which takes a moment: Base UI puts a swiped sheet back up unless it's
  // closed by the next frame. By entry, so opening the task again isn't mistaken for the one
  // closing.
  const [closing, setClosing] = useState<string>();
  if (closing !== undefined && closing !== current?.entry) setClosing(undefined);
  const open = current !== undefined && current.entry !== closing;
  useReturnFocus(open);

  const person = typeof page === "string" ? undefined : page.person;
  const toPage = () =>
    person === undefined
      ? navigate({ to: page as "/" | "/search", replace: true })
      : navigate({ to: "/people/$userId", params: { userId: person }, replace: true });

  // Back to the page the sheet was opened over; a link opened in a new window has none
  const close = () => {
    if (!open) return;
    setClosing(current.entry);
    if (isFirstPage(router.history.location.state)) void toPage();
    else router.history.back();
  };

  // In place of the open sheet, so closing the parent lands on the page, not back on its subtask
  const openTask = (id: string) =>
    void (person === undefined
      ? navigate({
          to: page === "/" ? "/task/$taskId" : "/search/task/$taskId",
          params: { taskId: id },
          replace: true,
        })
      : navigate({
          to: "/people/$userId/task/$taskId",
          params: { userId: person, taskId: id },
          replace: true,
        }));

  if (!shown) return null;
  return (
    // Its own boundary, so the page stays when the sheet's chunk can't load
    <CatchBoundary getResetKey={() => shown.entry} errorComponent={open ? ErrorComponent : Nothing}>
      <CloseWhenMissing key={shown.entry} taskId={shown.taskId} onMissing={close} />
      <Suspense>
        <TaskDetail
          taskId={shown.taskId}
          at={shown.at}
          open={open}
          onClose={close}
          onClosed={() => setShown(undefined)}
          onOpenTask={openTask}
        />
      </Suspense>
    </CatchBoundary>
  );
}

const Nothing = () => null;

const CloseWhenMissing = ({ taskId, onMissing }: { taskId: string; onMissing: () => void }) => {
  const { data: tasks, isLoading } = useTasks();
  // The saved lists can predate the task a notification links to, so wait for the fetch too
  const fetching = useIsFetching({ queryKey: ["tasks"] }) > 0;
  const missing = !isLoading && !fetching && !tasks?.some((t) => t.id === taskId);
  const leave = useEffectEvent(onMissing);
  useEffect(() => {
    if (missing) leave();
  }, [missing]);
  return null;
};
