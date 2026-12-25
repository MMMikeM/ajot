import { useState } from "react";
import { useCategories, useContacts } from "~/lib/db/hooks";
import { onRefused } from "~/lib/db/offline";
import { newMember, shareList, unshareList } from "~/lib/db/share-list";
import type { ListMember } from "~/lib/list-members";
import type { Contact } from "~/lib/types";
import { useAuthToken } from "~/lib/auth/token";
import { pushUndoToast, tellRefused, toastManager } from "~/lib/undo-toast";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "~/components/ui/drawer";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { ColorDot } from "~/components/ui/color-dot";
import { InitialsAvatar } from "~/components/ui/initials-avatar";
import { SectionLabel } from "~/components/ui/section-label";
import { ListRow } from "~/components/ui/list-row";
import { RevealButton, RevealGroup } from "~/components/ui/reveal-button";
import { TextStack } from "~/components/ui/text-stack";
import { keepOpenOnToastPress } from "~/components/sheet-open-change";
import { dockedSheet } from "~/components/docked-sheet";
import { useBackToClose } from "~/lib/hooks/use-back-to-close";
import { InviteButton } from "~/components/InviteButton";

export function CategoryCollabSheet({
  categoryId,
  open,
  onClose,
  onClosed,
}: {
  categoryId: string;
  open: boolean;
  onClose: () => void;
  /** Once it has slid away */
  onClosed: () => void;
}) {
  useBackToClose(open, onClose);
  const [addedLastContact, setAddedLastContact] = useState(false);

  const { data: allCategories = [] } = useCategories();
  const { data: allContacts = [] } = useContacts();

  const category = allCategories.find((c) => c.id === categoryId);
  const collabs = category?.collaborators ?? [];

  const isAuthed = !!useAuthToken();
  const collabIds = new Set(collabs.map((c) => c.userId));
  const addableContacts =
    isAuthed && category ? allContacts.filter((c) => !collabIds.has(c.contactUserId)) : [];

  const share = ({ contactUser }: Contact) => {
    setAddedLastContact(addableContacts.length === 1);
    const member = newMember(categoryId, contactUser);
    const { name } = contactUser;
    const sharing = shareList(member);
    const undoToastId = pushUndoToast({ before: "Shared with ", name }, () => {
      onRefused(unshareList(member).transaction, tellRefused(`Still shared with ${name}.`));
    });
    onRefused(sharing, (err) => {
      toastManager.close(undoToastId);
      tellRefused(`Not shared with ${name}.`)(err);
    });
  };

  const removeWithUndo = (member: ListMember) => {
    const { name } = member.user;
    const { transaction, undo } = unshareList(member);
    const undoToastId = pushUndoToast({ before: "Removed ", name }, () => {
      onRefused(undo(), tellRefused(`Couldn't bring back ${name}.`));
    });
    onRefused(transaction, (err) => {
      toastManager.close(undoToastId);
      tellRefused(`Still shared with ${name}.`)(err);
    });
  };

  return (
    <Drawer
      open={open}
      onOpenChange={keepOpenOnToastPress((next) => {
        if (next) return;
        setAddedLastContact(false);
        onClose();
      })}
      onOpenChangeComplete={(next) => {
        if (!next) onClosed();
      }}
    >
      <DrawerContent className={dockedSheet}>
        <DrawerHeader className="gap-1 px-6 pt-4 pb-2 touch:px-5">
          <DrawerTitle className="font-display text-2xl leading-tight font-normal">
            Share list
          </DrawerTitle>
          {category && (
            <DrawerDescription className="flex items-center gap-2">
              <ColorDot size="sm" color={category.color ?? undefined} />
              <span dir="auto">{category.name}</span>
            </DrawerDescription>
          )}
        </DrawerHeader>
        <div className="flex flex-col gap-6 px-6 pt-2 pb-8 touch:px-5">
          {collabs.length > 0 && (
            <div className="flex flex-col gap-2">
              <SectionLabel>Shared with</SectionLabel>
              {collabs.map((member) => (
                <ListRow key={member.userId} className="-mx-2">
                  <InitialsAvatar name={member.user.name} userId={member.userId} size="md" />
                  <TextStack title={member.user.name} subtitle={`@${member.user.username}`} />
                  <RevealGroup>
                    <RevealButton
                      aria-label={`Remove ${member.user.name}`}
                      onClick={() => removeWithUndo(member)}
                    >
                      Remove
                    </RevealButton>
                  </RevealGroup>
                </ListRow>
              ))}
            </div>
          )}

          {addableContacts.length > 0 && (
            <Select
              value={null}
              onValueChange={(v) => {
                const contact = addableContacts.find((c) => c.contactUserId === v);
                if (contact) share(contact);
              }}
            >
              <SelectTrigger className="self-start" aria-label="Add someone">
                <SelectValue placeholder="Add someone…" />
              </SelectTrigger>
              <SelectContent>
                {addableContacts.map((c) => (
                  <SelectItem key={c.contactUserId} value={c.contactUserId}>
                    {c.contactUser.name} (@{c.contactUser.username})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          {addableContacts.length === 0 && (
            <div className="flex flex-col items-start gap-3">
              <p className="text-sm text-hint">
                {collabs.length === 0
                  ? "No contacts yet."
                  : "Everyone in your contacts is on this list."}
              </p>
              <InviteButton
                label={collabs.length === 0 ? "Invite someone" : "Invite someone new"}
                takeFocus={addedLastContact}
              />
            </div>
          )}
        </div>
        <div className="h-[env(safe-area-inset-bottom,12px)] min-h-3" />
      </DrawerContent>
    </Drawer>
  );
}
