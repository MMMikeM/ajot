import { createFileRoute } from "@tanstack/react-router";
import { TaskSheet } from "~/components/task/task-sheet";

function PersonTaskSheet() {
  const { userId, taskId } = Route.useParams();
  const { at } = Route.useSearch();
  return <TaskSheet taskId={taskId} page={{ person: userId }} at={at} />;
}

export const Route = createFileRoute("/people/$userId/task/$taskId")({
  validateSearch: (search: Record<string, unknown>): { at?: "conversation" } =>
    search.at === "conversation" ? { at: "conversation" } : {},
  component: PersonTaskSheet,
});
