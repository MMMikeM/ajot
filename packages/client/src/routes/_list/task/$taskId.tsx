import { createFileRoute } from "@tanstack/react-router";
import { TaskSheet } from "~/components/task/task-sheet";

function ListTaskSheet() {
  const { taskId } = Route.useParams();
  const { at } = Route.useSearch();
  return <TaskSheet taskId={taskId} page="/" at={at} />;
}

// A message's notification opens the sheet at its conversation
export const Route = createFileRoute("/_list/task/$taskId")({
  validateSearch: (search: Record<string, unknown>): { at?: "conversation" } =>
    search.at === "conversation" ? { at: "conversation" } : {},
  component: ListTaskSheet,
});
