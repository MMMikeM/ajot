import { Suspense, lazy, useEffect, useEffectEvent } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useIsFetching } from "@tanstack/react-query";
import { useTasks } from "~/lib/db/hooks";

// Lazy-load: keeps the detail sheet out of the main bundle
// Prefetched on route load so the first open doesn't wait. Offline without a cached chunk the
// prefetch fails, so opening a task loads it again rather than replaying that failure.
const loadTaskDetail = () => import("~/components/task/detail");
const prefetchedTaskDetail = loadTaskDetail();
prefetchedTaskDetail.catch(() => {});
const TaskDetail = lazy(() => prefetchedTaskDetail.catch(loadTaskDetail));

export function TaskSheet({
  taskId,
  page,
  at,
}: {
  taskId: string;
  /** The page the sheet opens over: a person's is named by their user id */
  page: "/" | "/search" | { person: string };
  at?: "conversation";
}) {
  const router = useRouter();
  const navigate = useNavigate();
  const { data: tasks, isLoading } = useTasks();
  // The saved lists can predate the task a notification links to, so wait for the fetch too
  const fetching = useIsFetching({ queryKey: ["tasks"] }) > 0;
  const missing = !isLoading && !fetching && !tasks?.some((t) => t.id === taskId);

  const person = typeof page === "string" ? undefined : page.person;
  const toPage = () =>
    person === undefined
      ? navigate({ to: page as "/" | "/search", replace: true })
      : navigate({ to: "/people/$userId", params: { userId: person }, replace: true });

  // Back to the page the sheet was opened over; a link opened in a new window has none
  const close = () => {
    if (router.history.canGoBack()) router.history.back();
    else void toPage();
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

  const leaveMissing = useEffectEvent(() => void toPage());
  useEffect(() => {
    if (missing) leaveMissing();
  }, [missing]);

  return (
    <Suspense>
      <TaskDetail taskId={taskId} at={at} open onClose={close} onOpenTask={openTask} />
    </Suspense>
  );
}
