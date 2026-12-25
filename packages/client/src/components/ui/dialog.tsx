import { ComponentProps } from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";

import { cn } from "~/lib/utils";

const Dialog = ({ ...props }: DialogPrimitive.Root.Props) => {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
};

/** Fills the screen, over a backdrop that hides the page */
const DialogContent = ({ className, ...props }: DialogPrimitive.Popup.Props) => {
  return (
    <DialogPrimitive.Portal data-slot="dialog-portal">
      {/* forceRender: opened from a sheet, Base UI would let the sheet's backdrop stand in */}
      <DialogPrimitive.Backdrop
        forceRender
        data-slot="dialog-overlay"
        className="fixed inset-0 z-50 bg-viewer-backdrop transition-opacity duration-200 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0"
      />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        className={cn(
          "fixed inset-0 z-50 flex flex-col pt-[max(env(safe-area-inset-top,0px),var(--banner-h,0px))] pb-[max(0.75rem,env(safe-area-inset-bottom))] text-foreground transition-opacity duration-200 outline-none data-[ending-style]:opacity-0 data-[starting-style]:opacity-0",
          className,
        )}
        {...props}
      />
    </DialogPrimitive.Portal>
  );
};

const DialogTitle = ({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) => {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-sm font-medium", className)}
      {...props}
    />
  );
};

const DialogDescription = ({
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Description>) => {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-xs text-hint", className)}
      {...props}
    />
  );
};

const DialogClose = (props: ComponentProps<typeof DialogPrimitive.Close>) => (
  <DialogPrimitive.Close data-slot="dialog-close" {...props} />
);

export { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle };
