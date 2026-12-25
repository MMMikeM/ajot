import { Select as SelectPrimitive } from "@base-ui/react/select";
import { Check, ChevronDown } from "lucide-react";
import { type ComponentProps } from "react";
import { tv } from "tailwind-variants";

import { cn } from "~/lib/utils";
import type { StyledProps } from "~/lib/utils";

const Select = ({ ...props }: ComponentProps<typeof SelectPrimitive.Root>) => (
  <SelectPrimitive.Root data-slot="select" {...props} />
);

// pill signals a dropdown; quiet is text and a chevron, in a line of its own

const selectTriggerVariants = tv({
  base: [
    "group/select-trigger inline-flex items-center gap-1.5",
    "bg-transparent text-sm",
    "transition-colors outline-none",
    "disabled:pointer-events-none disabled:opacity-50",
    "whitespace-nowrap select-none",
  ],
  variants: {
    variant: {
      pill: [
        "rounded-full",
        "px-3 py-1.5 touch:h-11 touch:px-4",
        "border border-ghost text-hint",
        "hover:border-hint hover:text-foreground",
        "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
        "aria-expanded:border-border aria-expanded:text-foreground",
      ],
      quiet: [
        "h-9 min-w-0 gap-2 rounded-md font-medium text-muted-foreground touch:h-11",
        "hover:text-foreground aria-expanded:text-foreground",
        "focus-visible:ring-3 focus-visible:ring-ring/50",
      ],
    },
  },
  defaultVariants: { variant: "pill" },
});

type SelectTriggerProps = StyledProps<
  ComponentProps<typeof SelectPrimitive.Trigger>,
  typeof selectTriggerVariants
>;

const SelectTrigger = ({ className, variant, children, ...props }: SelectTriggerProps) => (
  <SelectPrimitive.Trigger
    data-slot="select-trigger"
    className={selectTriggerVariants({ variant, class: className })}
    {...props}
  >
    {children}
    <ChevronDown
      className="size-3 shrink-0 text-ghost transition-transform duration-150 group-aria-expanded/select-trigger:rotate-180"
      aria-hidden="true"
    />
  </SelectPrimitive.Trigger>
);

const SelectValue = ({ ...props }: ComponentProps<typeof SelectPrimitive.Value>) => (
  <SelectPrimitive.Value data-slot="select-value" {...props} />
);

// No Portal wrapper: Base UI Drawer is modal=true by default, which marks
// everything outside the drawer's DOM subtree `aria-hidden`. A portalled popup
// would land outside the drawer and be blocked. Rendering inline keeps the
// popup inside the drawer's accessible scope, and fixed positioning floats it
// out of the sheet's scroll box: positioned absolutely, that box clipped it to
// the two rows between the trigger and the sheet's edge.

const SelectContent = ({
  className,
  children,
  sideOffset = 4,
  ...props
}: ComponentProps<typeof SelectPrimitive.Popup> & { sideOffset?: number }) => (
  <SelectPrimitive.Positioner
    sideOffset={sideOffset}
    positionMethod="fixed"
    alignItemWithTrigger={false}
    align="start"
    className="z-50"
    // Popup is at least as wide as the trigger — avoids the narrow/centred look
    style={{ minWidth: "var(--anchor-width)" }}
  >
    <SelectPrimitive.Popup
      data-slot="select-popup"
      className={cn(
        "z-50 max-h-(--available-height) min-w-[8rem] overflow-y-auto rounded-lg border border-border bg-popover",
        "p-1 text-popover-foreground shadow-lg outline-none",
        "transition-[opacity,translate] duration-150",
        "data-[starting-style]:-translate-y-1 data-[starting-style]:opacity-0",
        "data-[ending-style]:-translate-y-1 data-[ending-style]:opacity-0",
        className,
      )}
      {...props}
    >
      <SelectPrimitive.List>{children}</SelectPrimitive.List>
    </SelectPrimitive.Popup>
  </SelectPrimitive.Positioner>
);

const SelectItem = ({
  className,
  children,
  ...props
}: ComponentProps<typeof SelectPrimitive.Item>) => (
  <SelectPrimitive.Item
    data-slot="select-item"
    className={cn(
      "flex cursor-default items-center gap-2 rounded-md px-3 py-1.5 touch:min-h-11",
      "text-sm text-hint outline-none touch:text-base",
      "hover:bg-muted hover:text-foreground",
      "data-[highlighted]:bg-muted data-[highlighted]:text-foreground",
      "data-[selected]:text-foreground",
      "transition-colors",
      className,
    )}
    {...props}
  >
    <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    <SelectPrimitive.ItemIndicator className="ml-auto">
      <Check className="size-3" aria-hidden="true" />
    </SelectPrimitive.ItemIndicator>
  </SelectPrimitive.Item>
);

export { Select, SelectContent, SelectItem, SelectTrigger, SelectValue };
