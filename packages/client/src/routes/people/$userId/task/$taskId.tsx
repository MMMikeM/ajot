import { createFileRoute } from "@tanstack/react-router";

// The layout shows the task's sheet, which stays while it slides away after this has gone
export const Route = createFileRoute("/people/$userId/task/$taskId")({
  validateSearch: (search: Record<string, unknown>): { at?: "conversation" } =>
    search.at === "conversation" ? { at: "conversation" } : {},
});
