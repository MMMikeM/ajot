import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";

import { TogglePill } from "~/components/ui/toggle-pill";
import { cn } from "~/lib/utils";

type RadioPillsProps<Value> = Omit<RadioGroup.Props<Value>, "className"> & { className?: string };

/** One choice from a few: a single Tab stop, whose arrow keys move between the pills. */
export const RadioPills = <Value,>({ className, ...props }: RadioPillsProps<Value>) => (
  <RadioGroup data-slot="radio-pills" className={cn("flex", className)} {...props} />
);

type RadioPillProps = Omit<Radio.Root.Props, "className" | "render" | "nativeButton">;

export const RadioPill = (props: RadioPillProps) => (
  <Radio.Root
    nativeButton
    render={(button, { checked }) => <TogglePill {...button} selected={checked} />}
    {...props}
  />
);
