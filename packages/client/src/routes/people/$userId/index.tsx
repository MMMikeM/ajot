import { createFileRoute } from "@tanstack/react-router";

// The person's page is the layout; this only marks no task being open
export const Route = createFileRoute("/people/$userId/")({
  component: () => null,
});
