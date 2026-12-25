---
name: Ajot
description: A calm, fast task list for daily capture
colors:
  background: "oklch(0.165 0.02 262)"
  surface: "oklch(0.205 0.014 262)"
  surface-muted: "oklch(0.245 0.013 262)"
  surface-raised: "oklch(0.27 0.017 262)"
  foreground: "oklch(0.95 0.012 90)"
  muted-foreground: "oklch(0.75 0.02 255)"
  hint: "oklch(0.71 0.016 255)"
  ghost: "oklch(0.38 0.014 262)"
  border: "oklch(1 0 0 / 13%)"
  shell: "oklch(0.215 0.018 262 / 88%)"
  sidebar: "oklch(0.19 0.018 262 / 88%)"
  primary: "oklch(0.62 0.16 135)"
  primary-foreground: "oklch(0.97 0.03 105)"
  primary-subtle: "oklch(0.22 0.035 140)"
  primary-selected: "oklch(0.24 0.045 138)"
  date: "oklch(0.8 0.06 75)"
  highlight: "oklch(0.33 0.035 80)"
  destructive: "oklch(0.704 0.191 22.216)"
  destructive-subtle: "oklch(0.22 0.04 22)"
  pending: "oklch(0.7 0.1 75)"
  viewer-backdrop: "oklch(0.1 0.012 262)"
  face-slate: "oklch(0.46 0.06 228)"
  face-iris: "oklch(0.46 0.06 275)"
  face-plum: "oklch(0.46 0.06 325)"
  face-clay: "oklch(0.46 0.06 25)"
  face-ochre: "oklch(0.46 0.06 70)"
  face-teal: "oklch(0.46 0.06 180)"
  face-foreground: "oklch(0.9 0.01 80)"
  inbox: "oklch(0.90 0.008 80)"
  category-rust: "oklch(0.58 0.17 25)"
  category-amber: "oklch(0.68 0.16 58)"
  category-gold: "oklch(0.74 0.13 85)"
  category-sage: "oklch(0.60 0.12 138)"
  category-spruce: "oklch(0.53 0.10 162)"
  category-slate: "oklch(0.55 0.07 228)"
  category-mauve: "oklch(0.55 0.13 315)"
  category-blush: "oklch(0.61 0.13 4)"
typography:
  wordmark:
    fontFamily: "DM Serif Display, serif"
    fontSize: "1.125rem"
    letterSpacing: "0.28em"
  headline:
    fontFamily: "DM Serif Display, serif"
    fontSize: "1.75rem"
    lineHeight: 1.25
  capture:
    fontFamily: "Figtree Variable, Inter Variable, sans-serif"
    fontSize: "1.125rem"
  title:
    fontFamily: "Figtree Variable, Inter Variable, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.375
  body:
    fontFamily: "Figtree Variable, Inter Variable, sans-serif"
    fontSize: "1rem"
    fontWeight: 500
    lineHeight: 1.5
  body-sm:
    fontFamily: "Figtree Variable, Inter Variable, sans-serif"
    fontSize: "0.875rem"
    lineHeight: 1.43
  meta:
    fontFamily: "Figtree Variable, Inter Variable, sans-serif"
    fontSize: "0.75rem"
    lineHeight: 1.33
  label:
    fontFamily: "Figtree Variable, Inter Variable, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    letterSpacing: "0.05em"
rounded:
  sm: "0.27rem"
  md: "0.36rem"
  lg: "0.45rem"
  xl: "0.63rem"
  pill: "1.17rem"
  full: "9999px"
spacing:
  gutter: "1.5rem"
  gutter-touch: "1.25rem"
  row-y: "0.625rem"
  row-x: "0.5rem"
components:
  button-primary:
    backgroundColor: "{colors.primary-subtle}"
    textColor: "{colors.primary}"
    rounded: "{rounded.pill}"
    height: "2.25rem"
  button-subtle:
    textColor: "{colors.hint}"
    rounded: "{rounded.pill}"
  toggle-pill-selected:
    backgroundColor: "{colors.primary-selected}"
    textColor: "{colors.primary}"
    rounded: "{rounded.full}"
  toggle-pill:
    textColor: "{colors.hint}"
    rounded: "{rounded.full}"
  task-row:
    textColor: "{colors.foreground}"
    typography: "{typography.body}"
    rounded: "{rounded.lg}"
    padding: "0.625rem 0.5rem"
  sheet:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.xl}"
  sheet-row-active:
    backgroundColor: "{colors.primary-selected}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.lg}"
  toast:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.hint}"
    rounded: "{rounded.lg}"
  add-button:
    backgroundColor: "{colors.primary-subtle}"
    textColor: "{colors.primary}"
    rounded: "{rounded.full}"
    size: "2rem"
---

# Design System: Ajot

## Overview

**Creative North Star: "The Quiet Instrument"**

Ajot is a notepad left on a clean desk late at night. It is dark, calm and low-stimulus: blue-black ink under paper-white text, built to be glanced at dozens of times a day on the new-tab page and read at leisure on the couch. The task list is the interface; everything else fades until it is needed.

Hierarchy comes from spacing and weight, not colour or decoration. The only real colour is a leaf-green primary, used sparingly. Depth comes from tonal layering on a textured, gradient-lit background rather than from cards and shadows. Content must feel anchored to a surface, not adrift on the gradient: on desktop that surface is a single inset sheet, the notepad on the desk.

**Key Characteristics:**

- Dark mode only: cool, low-chroma ink surfaces, with the warmth kept in the text and accents.
- A serif wordmark and list titles (DM Serif Display) over a quiet sans body (Figtree).
- Solid secondary tokens (`hint`, `ghost`) instead of opacity-washed text.
- Underline inputs, pill buttons, no boxed cards.
- Touch and pointer each get their own layout, with full feature parity.

## Colors

A near-monochrome ink palette: blue-black surfaces, slate secondary text and warm paper-white primary text, with a single leaf green. Surfaces are cool and very low in chroma; warmth lives only in the foreground, the date and the category swatches.

### Primary

- **Leaf Green** (`oklch(0.62 0.16 135)`): a checkbox being ticked (a solid fill during the 450ms hold), links, the toast countdown and selected states. The only saturated colour in the chrome. Hue 135 keeps it from turning chartreuse against the blue surfaces; lightness 0.62 keeps the checkmark (`primary-foreground`) at 3:1 while green text stays above 4.5:1 on `shell`, `primary-subtle` and `primary-selected`. Done checkboxes recede to a `primary` check on `primary-subtle` with a `primary/35` edge (4.98:1 for the check), in the list and the detail sheet alike, so finished work doesn't outshine open tasks.
- **Primary Subtle / Selected** (`oklch(0.22 0.035 140)` / `oklch(0.24 0.045 138)`): dark green surfaces for the touch add button, selected toggle pills and the active row in the category sheet.

### Neutral

- **Background** (`oklch(0.165 0.02 262)`): the page (the desk), under the texture and gradients. The same value is inlined on `<html>` in `index.html` for the first paint; `theme-color`, the manifest and the icons use `#151a22`.
- **Shell** (`oklch(0.215 0.018 262 / 88%)`): the surface of the column, a step lighter than the desk so the panel reads as an object on it.
- **Sidebar** (`oklch(0.19 0.018 262 / 88%)`): the desktop sidebar, recessed a step below `shell` so the list stays the lighter, leading page.
- **Surface / Surface Muted / Surface Raised** (`oklch(0.205 …)` / `oklch(0.245 …)` / `oklch(0.27 …)`): rows, swipe trays and hover wells, then sheets and popovers. Each step up is lighter.
- **Foreground** (`oklch(0.95 0.012 90)`): task titles and primary text, a warm paper white.
- **Hint** (`oklch(0.71 0.016 255)`): secondary labels, counts and subtle buttons. The dimmest token allowed for readable text.
- **Ghost** (`oklch(0.38 0.014 262)`): decorative, non-text affordances only, such as underline borders, dividers and the hover grip.

### Accents with a job

- **Date** (`oklch(0.8 0.06 75)`): due-date labels, a warm sand against the ink.
- **Destructive** (`oklch(0.704 0.191 22.216)`) on **Destructive Subtle** (`oklch(0.22 0.04 22)`): overdue dates, delete actions and errors.
- **Pending** (`oklch(0.7 0.1 75)`): syncing state.
- **Faces** (Slate, Iris, Plum, Clay, Ochre, Teal: `oklch(0.46 0.06 h)` at hues 228, 275, 325, 25, 70 and 180, with `face-foreground` initials): one per person, picked from their user id, so the same person has the same colour everywhere (People, the sharing sheets, the sidebar, rows). Muted and equally light, so no person reads louder than another and the initials stay above 5:1 at every hue.
- **Category swatches** (Rust, Amber, Gold, Sage, Spruce, Slate, Mauve, Blush): warm-leaning, lower-chroma colours chosen to sit on the dark background. The Inbox uses a warm off-white (`oklch(0.90 0.008 80)`). A list without a colour shows a `ghost` dot everywhere (sidebar, sheet, list title, adding-to chip), never the Inbox white.

### Named Rules

**The Solid Token Rule.** Secondary text uses `hint` or `ghost`, never `text-foreground/50` or any opacity on a text colour.

**The Contrast Floor Rule.** Readable text meets 4.5:1 on every surface it sits on. `ghost` is never used for text, placeholders or functional icon buttons.

## Typography

**Display Font:** DM Serif Display (with serif fallback)
**Body Font:** Figtree Variable (with Inter Variable and sans-serif fallbacks)

**Character:** A literary serif for identity and orientation, paired with a soft geometric sans that stays out of the way.

### Hierarchy

- **Wordmark** (DM Serif Display, 1.125rem, uppercase, tracking 0.28em): "AJOT" in the header. Kept small so the list title leads.
- **Headline** (DM Serif Display, 1.75rem, 1.25): the active category as the list title, with its colour dot and open count, on both targets. Page titles (People, sign-in) use the same style.
- **Display** (DM Serif Display, 1.5rem): the empty-list phrases and the sharing sheet's title. A step under the headline and in `muted-foreground` on the list, so an empty list's phrase never competes with the list title above it.
- **Capture** (Figtree, 1.125rem): the "What needs doing?" input.
- **Title** (Figtree 600, 1.125rem, 1.375): the task title in the detail sheet.
- **Body** (Figtree 500, 1rem, 1.5): task titles in the list, wrapping to at most two lines.
- **Body Small** (Figtree, 0.875rem): subtasks in the list, and the detail sheet's rows, subtasks and notes on desktop. On touch the sheet's rows, subtasks and notes all step up to 1rem, the size of the fields that edit them, so a note or subtask doesn't change size between reading and editing it.
- **Meta** (Figtree 400, 0.75rem, 1.33): due dates, row descriptions, the "2 done" subtask fold and the sidebar's counts. Counts that stack in a column (header, sidebar, lists sheet) use tabular figures; left-aligned counts and date labels keep Figtree's proportional ones, whose narrow "1" reads better in running text.
- **Label** (Figtree 500, 0.75rem, tracking 0.05em, uppercase): group headings in lists, such as "Done (2)", the lists sheet's "Lists", "Shared with me" and search's groups. Page sections on People, Settings and the sharing sheet use a sentence-case `SectionLabel` (Figtree 500, 0.875rem, `hint`) instead.
- **Avatar initials** (Figtree 600, 11px, tight tracking) in a 22px circle; the 28px `md` size uses 12px. Nothing smaller.

## Layout

- **Desktop (fine pointer, at least 44rem wide; the `desk:` variant and `useIsDesk`):** the category sidebar (`--sidebar-w`, 13rem) and the list column (`--column-w`, 28rem, 1.5rem gutters) form one sheet centred on the page: the column on `shell`, the sidebar on the recessed `sidebar` tone behind a faint hairline. The sheet is inset `--sheet-inset` (2rem) from the top and bottom of the window, with `2xl` corners and one `shadow-sheet` cast by the column's `::after` under both halves, so it reads as a notepad on the desk rather than a stripe down the window. The panel geometry lives in those tokens and the derived `--column-shift` and `--panel-left`; the column, sidebar, task detail sheet and share sheet all read from them. AppShell draws the sidebar's surface so it is in the first paint; the sidebar's items arrive with the data. Top to bottom, the column holds the header, the list title, the capture input (autofocused) and the list. People keeps the sidebar (lists can't be reordered there), so moving between it and the list doesn't shift the column; sign-in and invite pages use a lone centred column. Narrower pointer windows fall back to the lone column. The task detail sheet docks inside the same geometry: aligned with the column, its bottom inset `--sheet-inset` from the window, with `2xl` corners on every side, so it reads as a page of the notepad rather than a drawer from the window edge.
- **Touch (coarse pointer):** a full-height (`100dvh`) column up to 32rem wide. From top to bottom: header (wordmark and sync status), the tappable list title, the scrolling list, and the input bar pinned to the bottom edge. The gutter is `max(1.25rem, safe-area insets)`, and the input bar pads for the home indicator (less while typing, when the keyboard covers it). The list's top and bottom edges fade only when rows have scrolled past them (`scroll-edge-fade`, a scroll-driven mask; no fade where scroll timelines are unsupported). The bottom fade is about a row deep (4.5rem), so it dims the last row's text wherever the fold falls, which is the cue that the list continues; it eases out over the last 4.5rem of scroll. Layout switches on pointer type (`touch:` variant), not viewport width.
- **Rhythm:** rows use 0.625rem vertical padding, with tight groups inside a row and larger gaps between sections.
- **Negative space:** the inset sheet, its shadow and the list title anchor the desktop layout; the space around the sheet is the desk (texture, bloom and vignettes), not unused column.

## Elevation & Depth

Flat at rest. Depth comes from tonal layering (background, then surface, surface-muted and surface-raised) over a textured backdrop: SVG fractal noise blended with `soft-light`, a cool, moonlit radial bloom from the top, darkening towards the bottom, and soft side vignettes. The gradients paint first as CSS (`index.html`), then a WebGL canvas (`lib/desk.ts`) redraws them in floats with one level of dither, since the CSS ones band into stripes on 8-bit screens; the two must stay matched, and the CSS stays where WebGL is unavailable. Shadows appear only on floating layers: `shadow-sheet` (a white hairline ring plus a long, soft drop) under the desktop sheet, `shadow-md` on popovers and `shadow-lg` on toasts. Bottom sheets sit over a dim, lightly blurred backdrop (`oklch(0.06 0.012 262 / 40%)`), and a picture opened from a task over an opaque one (`viewer-backdrop`).

## Shapes

- Base radius 0.45rem. Rows and toasts use `lg`; bottom sheets round their top corners with `xl`.
- Buttons are pills (`1.17rem`); toggle pills, avatars, colour dots and the touch add button are full circles or capsules.
- Checkboxes use a 6px radius.
- Inputs have no box: a single underline only.

## Components

### Buttons

- **Shape:** pill (`1.17rem`).
- **Variants:** primary (the default: a `primary-subtle` pill with `primary` text, as the touch add button uses; light text on the solid `primary` fill measures about 3.2:1, under the Contrast Floor), outline, ghost (muted well on hover), subtle (hint text that brightens on hover) and link. A destructive intent recolours ghost and subtle buttons.
- **Touch:** the sizes carry their own touch sizing: `xs` is 36px with a 44px target around it and its text steps up to Body Small, `sm` and `default` are 44px, and `lg` is 44px on both. Call sites don't add `touch:h-*` or `touch:text-*`.
- **Bleed:** `bleed="start"` or `"end"` pulls a button out by its padding and border, so its label or glyph lines up with the column edge at both pointer sizes. `"desk-end"` does so only on desktop, for the header's sync status.

### Toggle Pills

- Unselected pills show hint text; selected pills show a dark green fill with primary text. Used for single-choice sets such as Assignee.

### Inputs

- **Style:** transparent, bottom border in `ghost`, placeholder in `hint`.
- **Focus:** the underline brightens to `hint`; there is no ring.
- **Size:** at least 16px on phones, so iOS doesn't zoom on focus.

### Task Row

- A checkbox pinned to the first title line, then the title (wraps to two lines), then the meta: due date (`date`, or `destructive` when overdue; past dates stay dates, "Oct 25", the width of "3d ago", so they read as when the task was due rather than its age, and screen readers hear "Oct 25, overdue"), whose task it is, and the assignee. As in the sidebar, a face means whose task it is: a task shared with you, or someone else's task in a list shared with you or by you, shows its owner's face, while a task you shared shows a `hint` people glyph ("Shared with …" on hover and for screen readers), never a recipient's face. The assignee is a hollow face (`hint` initials in a ring of their colour), so it doesn't read as the owner. A task sent to you is yours, so its sender gets words, never a face: a `hint` "From Sarah" (their first name) in the meta. A task with a conversation shows a speech glyph and its message count before the people: `primary` while someone else's message is unread, `hint` once it's read on any of your devices. Every chip carries an accessible name ("Sarah Murray's task", "Assigned to Sam Okafor", "Sent by Sarah Murray", "3 messages, 2 unread"). Checkboxes align with the capture input's left edge and the meta with its right edge; the title takes all the width between. Titles, like everything people write (notes, list and people's names, fields), take their own direction (`dir="auto"`), so a Hebrew or Arabic title orders its words and punctuation and truncates right to left. It stays left-aligned beside its checkbox, since the swipe tray and hover actions cover the row's right end; names inside English copy are isolated the same way. On touch a task's checkbox and its due date each take a 44px target (a `::after`, so the row doesn't grow); the checkbox's reaches left into the gutter (the list's clip sits 20px out for it) and stops short of the title, so a tap on the title's first letter opens the task. Subtask rows sit closer than 44px, so their checkbox and date keep their smaller targets.
- **Reordering:** there's no grip; the row itself is the handle. On touch a long press (250ms, before the finger moves) picks it up, so a tap still opens the task, a quick flick still scrolls, and the swipe tray stays shut while dragging. Rows don't select text or show the iOS callout during the hold. With a mouse the row picks up once it moves 5px, so a click still opens the task. Subtasks reorder only within their parent. Done rows, and subtasks under them, aren't sortable. A dragged row lifts onto `popover` with `shadow-md`, carrying its subtasks inside one lift. Keyboard reordering isn't offered yet.
- **Keyboard:** the open list and the Done list are one tab stop each. Tab lands on the checkbox of the row last focused (the first row once that one has left), walks that row's controls, then leaves the list. Up/Down or j/k move to the next row's checkbox, subtasks included, and Home/End to the first and last; Space ticks and Enter opens.
- **Desktop quick actions:** hover or keyboard focus reveals Set due date (only when undated), Add subtask and Delete as `hint` icon buttons floating over the row's end. Nothing reserves space for them at rest: the title's tail fades out beneath them (`fade-under-actions`, sized by the row's `--actions-w`) and the meta slides left to clear them.
- **Touch quick actions:** swipe left to reveal a tray on `surface-muted` with Date and Subtask (not on done rows), plus Delete on `destructive-subtle`. The tray is as wide as its actions, each cell as wide as the widest label and at least 56px. It slides in over the row's end while the row stays put, so the checkbox and the start of the title stay in view and say which task Delete would remove; the title fades for 1.5rem where the tray covers it, and the meta goes under the tray. When the task isn't yours to delete, the tray simply has no Delete; the owner's face, which the row shows at rest, says whose it is. The row is transparent at rest and turns opaque only while swiping (`data-swiping`), so rows never read as stacked cards. On a device's first visit, the top row slides open once to show the tray.
- **Completing:** a ticked row holds its checked, struck-through state, dimmed to 60%, for 450ms, so the tick is seen and a mis-click can be undone by ticking again in that window. Then it leaves (opacity and a 4px drop, 150ms), the rows below glide up into its place (`FlipList`: transform only, 260ms, ease-out), and in an open Done it fades in with a 4px rise (200ms), its checkbox receded. An Undo brings it back to the list with the same fade. Only up to three rows arriving at once fade in, so a list loading or syncing in simply appears. Under reduced motion nothing glides or drops; rows only fade. With the keyboard, focus moves to the next row's checkbox (else the previous one, else the capture input) before the row leaves; pointer focus stays put, so a tap never raises the on-screen keyboard.
- **Subtasks:** the thread drops from the centre of the parent checkbox, and subtask checkboxes align with the parent title. Done subtasks fold into a `hint` line at the end of the thread ("2 done") that opens the task; it is left out on done parents. Once every subtask is done, the open parent's checkbox takes a `primary` edge, in the list and the detail sheet: ready to tick.
- **Done section:** a "Done (n)" label toggle, its open chevron's ink on the checkboxes' left edge, that remembers being open or closed per device. When a task moves from the list into Done (here or on another device), the count drops in (opacity and a half-line fall, 320ms), so a closed section still shows where it went; not on load, a list switch or an Undo, and not under reduced motion.
- **List rows elsewhere** (detail sheet, People, sharing): hover-revealed actions sit in a `RevealGroup`, which floats over the row's end on the row's hover colour on desktop and stays in flow on touch.
- **A person's page** (a contact in People opens it): their name as the page title, capture with them already picked (placeholder "Start something…", in the input bar's place: under the title on desktop, at the foot on touch), then each task with a conversation they're in, the one that moved last first. A row is the title (`foreground`, 500), the last message on one line (`muted-foreground`, "You: " before yours, a first name before anyone else's when more than the two of you are in it) and when it was written in `hint` at the end ("18:02", "Yesterday", "Oct 25"). A row opens the task's sheet over the page at the conversation; a task started here opens the same way, ready for the first message. Empty: "Nothing to talk about with Sarah yet."

### Navigation

- **Wording:** the interface says "list" throughout ("Add list", "List options", "Share list"); code identifiers keep "category".
- **Desktop:** the sidebar lists Inbox and the lists with colour dots. Inbox is always there, even when empty. Long names truncate, with the full name on hover. The active item shows a short coloured bar; items double as drop targets for dragged tasks. Open-task counts sit in a fixed-width right column, so they line up down the sidebar. Lists shared with you sit under a "Shared with me" label, each with its owner's avatar after the name (full name on hover). The per-category options button fades in over the count on hover or focus, so the row never reflows. "Add" lines up with the category names. Choosing a list from People returns to the list, and the People link shows as active there; it shows only when signed in. Settings sits under People, signed in only, and shows as active on its page. Below the `desk:` breakpoint a fine-pointer window switches to the touch pattern: the sidebar hides and the list title opens the category sheet.
- **Whose list:** a face on a list always means it is that person's list. Your own list that others can see shows a `hint` people glyph after its name instead ("Shared with …" on hover and for screen readers), never a collaborator's face.
- **List options:** Rename, Colour, Share and Delete or Leave share one item style with icons. The first swatch is "No colour", a hollow `hint` ring struck through, so it doesn't read as a grey; chosen, the tick replaces the stroke. The chosen swatch shows a ring and tick, and is marked `aria-pressed`, so selection doesn't rely on colour.
- **Touch:** a list's options open as a sheet over the lists sheet (nested in it), headed by the list's dot and name in the serif, so they come up where the thumb is rather than as a popover by the row. The active list is the serif list title at the top (colour dot, name, open count) and a smaller "● List ⌄" chip above the input. Both open the same bottom sheet, headed "Lists", which lists them with open-task counts, marks the active row with `primary-selected`, and holds the add-list, per-list options, People and Settings entries (both signed in only). Long names wrap instead of truncating, with the colour dot on the first line. Lists shared with you sit under a "Shared with me" label, with the owner's name as a suffix.

### Search

- **Where:** the list screen gains nothing. Desktop: a quiet "Search" row at the top of the sidebar, with a `/` key hint; `/` opens it from anywhere except a field being typed in (the empty capture input doesn't count). Touch: a "Search all lists" field at the top of the lists sheet. Both open `/search`, where the serif list title becomes the search field and results fill the list's place.
- **Results:** every task on the device, done ones, subtasks, descriptions and notes, matched with Ekrina. Open tasks group under their list's dot and name in the sidebar's order; done ones follow in one quieter "Done" group with their list and completion date. A match is a warm `highlight` wash (`oklch(0.33 0.035 80)`), dark enough that `hint` snippet text on it keeps 4.5:1; its text keeps the row's colour. In the dormant light theme no wash light enough for muted text would show on white, so a match there also darkens its text to `foreground`. The field's search icon sits centred where the title's dot was, so the title's text doesn't move when `/` opens it. A match in a description or note shows that line; a subtask shows the task it sits under. A typo shows "Showing results for …".
- **Add:** when no task has exactly that title, an outline pill adds it to the list search was opened from; with nothing found it's the `primary-subtle` pill under "Nothing matches.", in the Empty List voice.
- **Opening one** sheets it over the results, and closing lands back on them with the query kept.
- **Keyboard:** Down from the field moves to the first result and Up/Down between them, Up from the first going back to the field; Enter opens the focused result, and in the field the first one. Escape in the results returns to the field, and in the field closes search. Focus moves to each result's own button, so a screen reader reads it, and a hidden status counts the results as the query changes.

### Empty List

- A time-of-day phrase ("Morning.", "All clear.", "Evening.", "All quiet.") in DM Serif Display at 1.5rem in `muted-foreground`, with a `hint` line pointing at the capture input (above on desktop, below on touch).
- When every task in a list is done, the list shows "All done." in the same style, over a `hint` time-of-day line ("Nothing left for tonight.", "Rest well."). It centres above the input bar on touch and sits under the input on desktop. It settles in (opacity and a 6px rise, 700ms) only when the last open task has just moved into Done (here or on another device), never on load, a list switch or an Undo, and appears without motion under reduced motion.

### Task Detail Sheet

- It slides up when opened and away however it's closed: Escape, a swipe (from where the finger let go), a press beside it, Back, or the task being deleted, here or on another device. The list behind takes presses and the keyboard as soon as it starts to close. Under reduced motion it fades instead.
- Everything adds where it lives. What a task has shows as it is; what it doesn't have yet is a quiet `hint` line in its place ("Add a date", "Share", "Assign", "Add a subtask", "Add a note"), its icon in the gutter brightening with its words. Icons hang in a gutter under the checkbox, so values start at the title's left edge. A line opens its field in the same place, focused within the tap so a phone raises its keyboard, and the field stays until the sheet closes; "Add a date" opens the native picker.
- **Header,** under the drag handle: where the task sits on the left, its trash can on the right. A top-level task shows its list's dot and name with a chevron, which opens the list picker; Inbox shows the Inbox dot. When the viewer can't move it (it's in a list that's someone else's to arrange), the name is plain text. A subtask shows "Subtask of …" with a corner-up arrow instead, which opens that task's sheet in place, so closing it lands on the list. The header text is Body Small in `muted-foreground`, quieter than anything below it.
- Then the title and checkbox, and the details (the description) under them, always there with an "Add details" placeholder and no underline until it's being edited. Each web address in the details shows again under them as a Leaf Green link line with the link glyph in the gutter, opening in a new tab, since the field itself can't be followed; its label drops `https://`, so the site leads. Then the facts: the date, the people (whoever it's shared with, each with Remove, then "Share with someone else"; or "Everyone in Home can see this" for a shared list), and the assignee. A subtask has no sharing, assignee or list of its own; when the task it's in is shared it says so, "With Sarah Murray, like the task it's in", naming everyone who can see it but the viewer, its owner included.
- **Subtasks and Notes** are sections under a sentence-case `SectionLabel` at the gutter's edge, shown once there's something in them; Subtasks counts "1 of 3" (done of total) at its end. Each note has the note glyph in the gutter and a `hint` stamp of when it was written under its text ("Today, 18:02", in the device's zone and the list's date style). Sections are separated by space only: no cards, no rules, no left borders.
- **Conversation** comes last, once anyone else can see the task (or someone has written in it), under a `SectionLabel` naming who it's with ("With Sarah", "With Sarah and Sam", or the shared list's name, "With Home"). It reads like a messaging app, kept low-stimulus: your messages are bubbles on the right on `primary-subtle`, everyone else's on the left on `muted`, both `foreground` text, rounded `2xl`. Messages from one person a few minutes apart are one turn: their corners meet tighter, the writer's face sits beside the turn's last bubble, its time in `hint` under it, and in a conversation with more than one other person their first name heads it. Tapping your own bubble edits it in place, with a trash can beside the field (Undo, as everywhere); a message not yet on the server says "Sending" in `pending` instead of its time, and an edited one adds "edited". The composer ("Message Sarah…", an underline field that grows, Enter sends and Shift+Enter starts a line, and a round `primary-subtle` send button) is pinned to the foot of the sheet on any task someone else can see, the content fading out under it rather than cut by a rule, and what you send scrolls into view above it. Notes stay private, and on such a task their label says so ("Notes · only you"). A subtask has no conversation of its own: its sheet offers "Talk about it on “…”", which opens its task's.
- Ticking, deleting the task, and deleting a subtask or note all offer Undo, as in the list.
- The trash can deletes. The task's is a bare icon in the header ("Delete task", or "Delete subtask" in a subtask's sheet, for screen readers and on hover), shown only to someone who may delete it; it closes the sheet. A subtask or note has a quiet trash can at its row's end ("Delete subtask", "Delete note"), revealed on hover on desktop and always shown on touch, so the note keeps nearly all of a 320px phone's row.
- A note, like a subtask's title, edits in place on a tap or click.
- The list picker lists Inbox, your lists, then those shared with you, each with its dot, in the sidebar's order; it floats free of the sheet's scroll box, so a short sheet still shows every list.
- A subtask's title edits in place on a tap or click, at the same size, so the row doesn't move; Enter or leaving the field saves, Escape keeps the old title and the sheet open. On a view-only share it's plain text, as are the title, details and date, and the sheet offers no date, details or subtasks to add; a note can still be added, as anyone who can see a task can note on it. Being a control of its own, it also keeps a tap on its first letters from landing on the checkbox beside it.
- Someone a task was shared with sees the owner's name ("Sarah Murray’s task"), never assignee pills or Share, and is never listed under "Shared with". So does anyone looking at someone else's task in a shared list. A task sent to you says "Sent by Sarah Murray" there instead. "Assign" is offered only to the owner of a top-level task that someone else can see.
- Sharing only offers contacts. With everyone already on it (or no contacts yet), the sharing row and the list's share sheet say so and offer People's invite ("Invite someone new"), which takes focus when it replaces the picker after the last contact is added.
- On touch every line, the header's chip and its trash can take a 44px target, and rows, subtasks and notes are 1rem; on desktop they're Body Small and the header's icons 16px.

### Connect Claude

- A section at the end of Settings, in the PWA and the extension: a `SectionLabel`, a `hint` line on what it's for, then one row per token (name over a `hint` line: what it may do, its last four characters, when it was last used, when it lapses), each with a Revoke that a hover reveals on desktop and touch always shows. Revoking asks first, since nothing brings a token back.
- "Make a token" opens a form in its place: an underline name field, a "Read only" check row and toggle pills for how long it lasts (30 days, 90 days, 1 year).
- A new token shows once, in a `muted` panel: the shell line that holds it and the `claude mcp add` command, each in a monospace block with a copy button, and Done.

### Toasts

- Surface card, bottom centre, with a countdown bar (`primary` at 40%, so it reads against the card) animated with `scaleX`. The bar follows the toast's own timeout, pauses while the stack is hovered or focused, and is absent for toasts without a timeout and under reduced motion. An Undo lasts 5s with a pointer and 8s on touch; it and its bar pause while the window is unfocused or the page hidden, so switching apps doesn't spend it. Dismiss is an icon button. On desktop they sit inside the sheet, centred on the list column; on touch they sit above the input bar (`--input-bar-h`). While a sheet is open they move above it, to the top of the screen (or of the desktop sheet's inset), on a layer above the sheet so Undo can be pressed without dismissing it. ⌘Z / Ctrl+Z presses the newest Undo, outside a field holding text, since an open sheet keeps Tab inside it.
- An Undo toast names what it brings back, so a stack of them says which is which: "“Renew passport” done", "“Work” and its tasks deleted", "Removed Sarah Murray". Tasks, notes and lists come first, quoted, so the name gets the most room; people aren't quoted. It stays on one line: a long name is cut short with an ellipsis, never the words around it. Other toasts, such as an error or the invite link, wrap.
- A toast behind the front one keeps its own height: it is moved and scaled so its top peeks above the front one's, and clipped to the front one's height, so stacking never resizes a toast.
- Hovered, focused from the keyboard (F6) or tapped, the stack fans out, 0.75rem apart, so every Undo can be pressed: upwards, or down over an open sheet, where the toasts start at the top of the screen. The pointer leaving, or a tap elsewhere, folds it again. Under reduced motion it jumps between the two.

### Update Banner

- When a newer deploy's worker takes over a page, a band across the top of the window asks for a reload: `primary-subtle` with a `primary/35` hairline under it, "A new version of Ajot is ready" in `foreground` over a `primary` line, and a solid `primary` Reload button with dark ink (the one place the app uses the solid fill, which dark text clears at 5:1 where light text doesn't). It can't be dismissed: an old build may no longer match the server. The column, sidebar and sheets sit its height (`--banner-h`) lower while it shows; once the page is hidden it reloads by itself.

### Sync Status

- A dot plus a text label (Sync, Syncing…, Offline · saved here, Not syncing · saved here) in the header, opening the account menu. The dot is `primary` when connected and `pending` (pulsing) while connecting or while changes are in flight. Not connected is a hollow `hint` ring that doesn't pulse: nothing is lost, so it never reads as an error, and both of its labels end in "saved here". It reads Offline · saved here when the device is offline, and Not syncing · saved here when the device is online but a reconnect fails twice in a row (the server can't be reached, which waiting for a connection won't fix); a single dropped connection reads as Syncing… while it retries. In both, the account menu says changes are saved on this device and will sync once the connection or the server is back, and screen readers hear "Offline" or "Not syncing" with "changes saved on this device". When sync comes back they hear "Back online" if the device was offline meanwhile, else "Syncing again". Signed out, the header shows Sign in instead.
- The account menu holds only the account and where to go (People, Settings, Sign out). The PWA's two setup steps are offered once, inline above the list, each dismissed for good on the device; after that they live in Settings: an "Install Ajot" row while the browser offers an install, then the switch for background updates. The build stamp, which tells one deploy from another in a bug report, sits in `hint` at the foot of Settings.

## Do's and Don'ts

### Do:

- **Do** keep the task list the loudest thing on screen; chrome fades until it is needed.
- **Do** use `hint` for secondary text and `ghost` only for non-text affordances.
- **Do** make anything revealed by `group-hover` reachable on touch: visible under `touch:`, or through the swipe tray.
- **Do** keep the trash can for deleting (it destroys; Undo brings it back) and the X for closing, dismissing or removing from a selection (nothing is destroyed).
- **Do** float overlays on touch above the input bar using `--input-bar-h`, not at `bottom-4`.
- **Do** animate progress with `scaleX` transforms, never `width`.
- **Do** use absolutely positioned overlays for panels that open inline.

### Don't:

- **Don't** use opacity to vary text colour (`text-foreground/50`).
- **Don't** show sync status as a tiny icon-only dot; it needs a label and a touch target.
- **Don't** let inline panels push the layout around.
- **Don't** reserve layout space for controls that are invisible at rest; float them over the content they cover.
- **Don't** force `text-sm` on phone inputs; keep the primitive's `text-base md:text-sm`.
- **Don't** pick category swatches from generic palettes; they must be warm-toned and sit well on the background.
- **Don't** tint the surfaces warm. Brown neutrals made the whole app read as murky; warmth belongs in the text, the date and the swatches.
- **Don't** use bright accents that jar at 2am, boxy cards, flat greys or default Tailwind styling.
