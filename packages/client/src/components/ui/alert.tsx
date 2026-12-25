import type { ComponentProps } from "react";

import { cn } from "~/lib/utils";

/** An error boxed above the form's own buttons; a screen reader hears it as it appears. */
export const Alert = ({ className, ...props }: ComponentProps<"div">) => (
  <div
    role="alert"
    data-slot="alert"
    className={cn(
      "rounded-md border border-destructive bg-destructive-subtle px-3 py-2 text-sm text-destructive",
      className,
    )}
    {...props}
  />
);
