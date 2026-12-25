import type { ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "~/components/ui/button";

/** An offer or a warning in one line above the list, until it's dismissed. */
export function HintRow({
  icon,
  action,
  onDismiss,
  children,
}: {
  icon: ReactNode;
  action?: ReactNode;
  onDismiss: () => void;
  children: ReactNode;
}) {
  return (
    <div className="mt-1.5 flex items-center gap-2 border-b border-border pb-2 text-xs text-hint [&>svg]:size-3.5 [&>svg]:shrink-0">
      {icon}
      <p className="min-w-0 flex-1 text-pretty">{children}</p>
      {action}
      <Button
        variant="subtle"
        size="xs"
        icon
        onClick={onDismiss}
        bleed="end"
        className="shrink-0"
        aria-label="Dismiss"
      >
        <X />
      </Button>
    </div>
  );
}
