import { createFileRoute } from "@tanstack/react-router";

// The layout shows the task's sheet, which stays while it slides away after this has gone.
// A message's notification opens it at its conversation.
export const Route = createFileRoute("/_list/task/$taskId")({
  validateSearch: (search: Record<string, unknown>): { at?: "conversation" } =>
    search.at === "conversation" ? { at: "conversation" } : {},
});
