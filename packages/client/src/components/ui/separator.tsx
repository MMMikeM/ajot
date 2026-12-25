import { Separator as SeparatorPrimitive } from "@base-ui/react/separator";
import type { ComponentProps } from "react";

import { cn } from "~/lib/utils";

type SeparatorProps = Omit<ComponentProps<typeof SeparatorPrimitive>, "className"> & {
  className?: string;
};

// No width of its own, unlike shadcn's w-full: a call site's side margins would overflow
export const Separator = ({ className, ...props }: SeparatorProps) => (
  <SeparatorPrimitive
    data-slot="separator"
    className={cn("h-px shrink-0 bg-border", className)}
    {...props}
  />
);
