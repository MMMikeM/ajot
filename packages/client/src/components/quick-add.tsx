import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Check, ImagePlus, SquareArrowOutUpRight, UserPlus } from "lucide-react";
import { MAX_SHARES_ON_ADD, MAX_TEXT, MAX_TITLE } from "@newtab-todo/shared/field-limits";
import { PersonChip, ShareSuggestions } from "~/components/task/share-picks";
import { suggestionsFor } from "~/components/task/mention";
import { Button } from "~/components/ui/button";
import { ColorDot } from "~/components/ui/color-dot";
import { Textarea } from "~/components/ui/field";
import { TogglePill } from "~/components/ui/toggle-pill";
import { Select, SelectContent, SelectItem, SelectTrigger } from "~/components/ui/select";
import { autoGrow } from "~/lib/auto-grow";
import { INBOX_COLOR } from "~/lib/constants";
import { ext, getStoredSession } from "~/lib/ext";
import { MSG_POPUP_ADD, type PopupAdd, type PopupReply } from "~/lib/popup-message";
import { titleWithoutSite } from "~/lib/page-title";
import { mayReadImages, readPageMeta } from "~/lib/page-meta";
import { shareWithAll, type WhereItGoes } from "~/lib/share-store";
import { OWNER_KEY, openSnapshotDb, readSnapshot } from "~/lib/snapshot-store";
import type { Category, Contact, Taggable } from "~/lib/types";

type Choice = { value: string; to: WhereItGoes; label: string; dot?: string };

const INBOX: Choice = { value: "inbox", to: { kind: "inbox" }, label: "Inbox", dot: INBOX_COLOR };

const LAST_CHOICE_KEY = "ajot-popup-destination";

const readLastChoice = () => {
  try {
    return localStorage.getItem(LAST_CHOICE_KEY);
  } catch {
    return null;
  }
};

const keepLastChoice = (value: string) => {
  try {
    localStorage.setItem(LAST_CHOICE_KEY, value);
  } catch {
    // Remembering it is a convenience; the add goes ahead without it
  }
};

type Choices = { lists: Choice[]; people: Taggable[] };

const ONLY_INBOX: Choices = { lists: [INBOX], people: [] };

/** Where a page can go and who it can be shared with, as the background last saved them. */
const loadChoices = async (userId: string | null): Promise<Choices> => {
  const db = await openSnapshotDb();
  try {
    const saved = await readSnapshot(db, [OWNER_KEY, "categories", "contacts"]);
    if (!userId || saved.get(OWNER_KEY) !== userId) return ONLY_INBOX;
    const lists = (saved.get("categories") as Category[] | undefined) ?? [];
    const contacts = (saved.get("contacts") as Contact[] | undefined) ?? [];
    return {
      lists: [
        INBOX,
        ...lists.map((list) => ({
          value: `list:${list.id}`,
          to: { kind: "list", categoryId: list.id } as const,
          label: list.name,
          dot: list.color ?? undefined,
        })),
      ],
      people: contacts.map(({ contactUser: { id, name, username } }) => ({ id, name, username })),
    };
  } finally {
    db.close();
  }
};

type ActiveTab = { id: number | undefined; title: string; url: string };

const activeTab = async (): Promise<ActiveTab> => {
  const [tab] = await ext.tabs.query({ active: true, currentWindow: true });
  return { id: tab?.id, title: tab?.title ?? "", url: tab?.url ?? "" };
};

const NAMED_IN_FULL = 3;

const namesOf = (people: Taggable[]) => {
  const names = people.map((person) => person.name);
  if (names.length > NAMED_IN_FULL) {
    const others = names.length - (NAMED_IN_FULL - 1);
    return `${names.slice(0, NAMED_IN_FULL - 1).join(", ")} and ${others} others`;
  }
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
};

/** What the page's toast says once it's in, such as "Added to Work and shared with Sarah". */
const doneMessage = (choice: Choice, people: Taggable[]) => {
  const added = `Added to ${choice.label}`;
  return people.length > 0 ? `${added} and shared with ${namesOf(people)}` : added;
};

const WherePicker = ({
  choices,
  choice,
  onChoose,
}: {
  choices: Choice[];
  choice: Choice;
  onChoose: (choice: Choice) => void;
}) => (
  <Select
    value={choice.value}
    onValueChange={(value) => {
      const chosen = choices.find((c) => c.value === value);
      if (chosen) onChoose(chosen);
    }}
    items={choices.map((c) => ({ value: c.value, label: c.label }))}
  >
    <SelectTrigger
      variant="underline"
      aria-label="Where it goes"
      className="h-9 min-w-0 gap-2 rounded-md border-0 py-0 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-expanded:text-foreground"
    >
      <ColorDot color={choice.dot} />
      <span dir="auto" className="truncate">
        {choice.label}
      </span>
    </SelectTrigger>
    <SelectContent className="max-h-[min(var(--available-height),18rem)]">
      {choices.map((c) => (
        <SelectItem key={c.value} value={c.value}>
          <span className="flex min-w-0 items-center gap-2.5">
            <ColorDot color={c.dot} />
            <span dir="auto" className="truncate">
              {c.label}
            </span>
          </span>
        </SelectItem>
      ))}
    </SelectContent>
  </Select>
);

/**
 * Who the page is shared with as it's added. Its suggestions open in the flow, under the row: a
 * toolbar popup is only as tall as its page, and would clip a list floating past its foot.
 */
const ShareRow = ({
  people,
  picked,
  onPick,
  onUnpick,
}: {
  people: Taggable[];
  picked: Taggable[];
  onPick: (person: Taggable) => void;
  onUnpick: (person: Taggable) => void;
}) => {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  // Enter picks only someone typed or arrowed to; otherwise it adds the page
  const [chosen, setChosen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  const full = picked.length >= MAX_SHARES_ON_ADD;
  const suggestions =
    open && !full ? suggestionsFor(people, query.trim().toLowerCase(), picked) : [];
  const showing = suggestions.length > 0;
  const activeIndex = Math.min(active, suggestions.length - 1);

  const show = () => {
    setOpen(true);
    setActive(0);
    setChosen(false);
  };

  // Closed after each pick, so the buttons below stay where they were for the next click
  const pick = (person: Taggable) => {
    onPick(person);
    setQuery("");
    setOpen(false);
  };

  const unpick = (person: Taggable) => {
    onUnpick(person);
    inputRef.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    const input = e.currentTarget;
    if (e.key === "Backspace" && !input.value && picked.length > 0) {
      e.preventDefault();
      onUnpick(picked.at(-1)!);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!showing) return show();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((activeIndex + step + suggestions.length) % suggestions.length);
      setChosen(true);
    } else if (e.key === "Enter" && (chosen || query.trim())) {
      e.preventDefault();
      if (showing) pick(suggestions[activeIndex]!);
    } else if (e.key === "Escape" && showing) {
      // Closes the list, not the popup
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  };

  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-1.5">
        {picked.map((person) => (
          <PersonChip key={person.id} person={person} onRemove={unpick} />
        ))}
        {!full && (
          <label className="flex h-7 min-w-24 flex-1 items-center gap-1.5 text-sm text-hint focus-within:text-foreground">
            <UserPlus aria-hidden="true" className="size-4 shrink-0" />
            <input
              ref={inputRef}
              type="text"
              aria-label="Share with"
              placeholder="Share"
              autoComplete="off"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                show();
              }}
              onKeyDown={onKeyDown}
              onFocus={show}
              onClick={() => !open && show()}
              onBlur={() => setOpen(false)}
              role="combobox"
              aria-expanded={showing}
              aria-controls={showing ? listId : undefined}
              aria-autocomplete="list"
              aria-activedescendant={showing ? `${listId}-${activeIndex}` : undefined}
              className="h-full min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-hint"
            />
          </label>
        )}
      </div>
      {showing && (
        <ShareSuggestions
          listId={listId}
          people={suggestions}
          activeIndex={activeIndex}
          onActive={setActive}
          onPick={pick}
          className="mt-1.5"
        />
      )}
    </div>
  );
};

const openAjot = () =>
  void ext.tabs.create({ url: ext.runtime.getURL("index.html") }).then(() => window.close());

/** The toolbar popup: the page open in this tab, as a task, to the Inbox or a list, and shared. */
export function QuickAdd() {
  const [signedIn, setSignedIn] = useState<boolean>();
  const [tab, setTab] = useState<ActiveTab>();
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [choices, setChoices] = useState<Choices>(ONLY_INBOX);
  const [choice, setChoice] = useState<Choice>(INBOX);
  const [picked, setPicked] = useState<Taggable[]>([]);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [picture, setPicture] = useState<{ src: string; attach: boolean }>();
  const titleRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    void (async () => {
      const [session, current] = await Promise.all([getStoredSession(), activeTab()]);
      setSignedIn(!!session);
      setTab(current);
      const tabTitle = titleWithoutSite(current.title, current.url) || current.url;
      setTitle(tabTitle);
      // The page's own title replaces the tab's once it's read, unless it's been typed over
      void readPageMeta(current.id).then(async (meta) => {
        if (meta.title || meta.siteName) {
          const own = titleWithoutSite(meta.title || current.title, current.url, meta.siteName);
          if (own) setTitle((typed) => (typed === tabTitle ? own : typed));
        }
        if (meta.image) setPicture({ src: meta.image, attach: await mayReadImages() });
      });
      setDetails(current.url);
      // After the title renders: the caret at its end, ready to add to it or press Enter
      requestAnimationFrame(() => {
        const field = titleRef.current;
        field?.focus();
        field?.setSelectionRange(field.value.length, field.value.length);
      });
      if (!session) return;
      const loaded = await loadChoices(session.userId).catch((err: unknown) => {
        console.error("[popup] couldn't read the saved lists:", err);
        return ONLY_INBOX;
      });
      setChoices(loaded);
      const last = readLastChoice();
      setChoice(loaded.lists.find((c) => c.value === last) ?? INBOX);
    })();
  }, []);

  const send = async (open: boolean) => {
    const trimmed = title.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setFailed(false);
    keepLastChoice(choice.value);
    const message: PopupAdd = {
      type: MSG_POPUP_ADD,
      tabId: tab?.id,
      title: trimmed,
      description: details.trim() || null,
      to: { ...choice.to, shareWith: shareWithAll(picked.map((person) => person.id)) },
      picture: picture?.attach ? picture.src : null,
      done: doneMessage(choice, picked),
      open,
    };
    try {
      const reply = (await ext.runtime.sendMessage(message)) as PopupReply | undefined;
      if (reply?.kept) return window.close();
    } catch (err) {
      console.error("[popup] couldn't hand it to the background:", err);
    }
    setFailed(true);
    setSending(false);
  };

  const togglePicture = () => {
    if (!picture) return;
    if (picture.attach) return setPicture({ ...picture, attach: false });
    // Asked inside the click: a browser lets an extension ask for a permission only then
    void ext.permissions
      .request({ origins: ["<all_urls>"] })
      .then((granted) => granted && setPicture({ ...picture, attach: true }))
      .catch((err: unknown) => console.error("[popup] couldn't ask to read images:", err));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void send(false);
  };

  const submitOnEnter = (event: KeyboardEvent<HTMLTextAreaElement>, needsModifier: boolean) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    if (needsModifier && !event.metaKey && !event.ctrlKey) return;
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  };

  if (signedIn === undefined) return <main className="min-h-76 w-90" aria-busy="true" />;

  if (!signedIn)
    return (
      <main className="flex w-90 flex-col items-start gap-3 p-5">
        <p className="text-base text-foreground">Sign in to Ajot to add pages from here.</p>
        <Button onClick={openAjot}>Open Ajot</Button>
      </main>
    );

  return (
    // Tall enough for the picker: a toolbar popup is only as tall as its page, and clips what floats
    <main className="flex min-h-76 w-90 flex-col px-5 pt-3 pb-4">
      <form onSubmit={submit} className="flex flex-1 flex-col">
        <div className="-ml-0.5 flex items-center justify-between gap-3">
          <WherePicker choices={choices.lists} choice={choice} onChoose={setChoice} />
          <span className="font-display text-xs tracking-wordmark text-hint uppercase">Ajot</span>
        </div>

        <Textarea
          ref={(field) => {
            titleRef.current = field;
            autoGrow(field);
          }}
          aria-label="Title"
          rows={1}
          maxLength={MAX_TITLE}
          enterKeyHint="done"
          value={title}
          onChange={(e) => {
            setTitle(e.target.value.replace(/\n/g, " "));
            autoGrow(e.target);
          }}
          onKeyDown={(e) => submitOnEnter(e, false)}
          className="mt-1 max-h-30 py-2 text-lg leading-snug font-semibold md:text-lg"
        />
        <Textarea
          ref={autoGrow}
          aria-label="Details"
          rows={1}
          maxLength={MAX_TEXT}
          placeholder="Add details"
          value={details}
          onChange={(e) => {
            setDetails(e.target.value);
            autoGrow(e.target);
          }}
          onKeyDown={(e) => submitOnEnter(e, true)}
          className="max-h-36 border-transparent py-1.5 text-sm wrap-anywhere text-muted-foreground md:text-sm"
        />

        {picture && (
          <div className="mt-3 flex items-center gap-3">
            <img
              src={picture.src}
              alt=""
              onError={() => setPicture(undefined)}
              className="size-10 shrink-0 rounded-md bg-muted object-cover"
            />
            <TogglePill
              selected={picture.attach}
              aria-pressed={picture.attach}
              onClick={togglePicture}
            >
              {picture.attach ? (
                <Check data-icon="inline-start" />
              ) : (
                <ImagePlus data-icon="inline-start" />
              )}
              Attach picture
            </TogglePill>
          </div>
        )}

        {choices.people.length > 0 && (
          <ShareRow
            people={choices.people}
            picked={picked}
            onPick={(person) => setPicked((people) => [...people, person])}
            onUnpick={(person) => setPicked((people) => people.filter((p) => p.id !== person.id))}
          />
        )}

        {failed && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            Ajot couldn't save it on this device. Try again.
          </p>
        )}

        <div className="mt-auto flex items-center justify-between gap-3 pt-4">
          <Button
            type="button"
            variant="subtle"
            bleed="start"
            disabled={!title.trim() || sending}
            // Keeps the share field's suggestions open, so the button stays under the pointer
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void send(true)}
          >
            <SquareArrowOutUpRight data-icon="inline-start" />
            Edit in Ajot
          </Button>
          <Button
            type="submit"
            disabled={!title.trim() || sending}
            onMouseDown={(e) => e.preventDefault()}
          >
            {picked.length > 0 ? "Add and share" : "Add"}
          </Button>
        </div>
      </form>
    </main>
  );
}
