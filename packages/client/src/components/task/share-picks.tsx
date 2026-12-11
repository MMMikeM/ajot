import { X } from "lucide-react";
import { InitialsAvatar } from "~/components/ui/initials-avatar";
import { cn } from "~/lib/utils";
import type { Taggable } from "~/lib/types";

const firstName = (name: string) => name.trim().split(/\s+/)[0];

/** Someone a task will be shared with as it's added, with an X to leave them out. */
export const PersonChip = ({
  person,
  onRemove,
}: {
  person: Taggable;
  onRemove: (person: Taggable) => void;
}) => (
  <span className="inline-flex h-7 max-w-40 items-center gap-1.5 rounded-full bg-muted pr-1 pl-0.5 text-sm text-foreground">
    <InitialsAvatar name={person.name} userId={person.id} />
    <span dir="auto" className="truncate">
      {firstName(person.name)}
    </span>
    <button
      type="button"
      aria-label={`Don't share with ${person.name}`}
      title={`Don't share with ${person.name}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => onRemove(person)}
      className="relative grid size-5 shrink-0 place-items-center rounded-full text-hint transition-colors after:absolute after:-inset-3 hover:text-foreground focus-visible:text-foreground focus-visible:outline-1 focus-visible:outline-hint touch:after:-inset-3"
    >
      <X className="size-3.5" />
    </button>
  </span>
);

/**
 * The people a combobox offers to share with. Its field keeps focus and the keys
 * (aria-activedescendant), which no native element beside a text field allows, so each option's
 * id is `${listId}-${index}`.
 */
export const ShareSuggestions = ({
  listId,
  people,
  activeIndex,
  onActive,
  onPick,
  className,
}: {
  listId: string;
  people: Taggable[];
  activeIndex: number;
  onActive: (index: number) => void;
  onPick: (person: Taggable) => void;
  className?: string;
}) => (
  <div
    className={cn(
      "rounded-lg border border-border bg-popover p-1 text-popover-foreground",
      className,
    )}
  >
    <p id={`${listId}-label`} className="px-2 pt-1 pb-1.5 text-xs text-hint">
      Share with
    </p>
    {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a combobox's popup listbox */}
    <div id={listId} role="listbox" aria-labelledby={`${listId}-label`}>
      {people.map((person, index) => (
        // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- picked with the field's keys, which keep focus
        <div
          key={person.id}
          id={`${listId}-${index}`}
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- an option of the listbox above
          role="option"
          aria-selected={index === activeIndex}
          onMouseDown={(e) => e.preventDefault()}
          onMouseEnter={() => onActive(index)}
          onClick={() => onPick(person)}
          className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm aria-selected:bg-muted touch:min-h-11 touch:text-base"
        >
          <InitialsAvatar name={person.name} userId={person.id} />
          <span dir="auto" className="min-w-0 truncate text-foreground">
            {person.name}
          </span>
          <span className="ml-auto shrink-0 text-xs text-hint touch:text-sm">
            @{person.username}
          </span>
        </div>
      ))}
    </div>
  </div>
);
