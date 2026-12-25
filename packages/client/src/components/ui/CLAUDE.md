# UI Primitives

Two tiers: primitives that started as shadcn's, and compositions of our own.

## Tier 1 — Primitives that started as shadcn's

Nearly every one has been changed since, so **never add one of these with `--overwrite`**: it drops the changes without a word. To take something from upstream, compare and copy it in by hand:

```sh
pnpm dlx shadcn@latest add <name> --diff   # prints upstream against ours, writes nothing
```

| File               | Component                              | What ours does differently                                                                                                                                                                                                                                                                                                                                            |
| ------------------ | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `input.tsx`        | `Input`                                | Box style. Imported only by `field.tsx`                                                                                                                                                                                                                                                                                                                               |
| `textarea.tsx`     | `Textarea`                             | Box style, raw `<textarea>`. Imported only by `field.tsx`                                                                                                                                                                                                                                                                                                             |
| `button.tsx`       | `Button`                               | Our variants, a touch size in every size, `icon` for square buttons and `bleed` to line a label up with a column edge                                                                                                                                                                                                                                                 |
| `checkbox.tsx`     | `Checkbox`                             | `field-disabled` in place of `group-has-disabled/field`: see the rule on `group-has-*` below                                                                                                                                                                                                                                                                          |
| `select.tsx`       | `Select`, `SelectTrigger`, …           | No portal, `positionMethod="fixed"` and a popup that scrolls within `--available-height`: positioned absolutely, a sheet's scroll box clipped it to the two rows between the trigger and the sheet's edge, and a long list of lists lost its top. Items take `touch:min-h-11 touch:text-base`                                                                         |
| `drawer.tsx`       | `Drawer`, `DrawerContent`, …           | Opens a frame after mounting, so a sheet that mounts open still slides in; on touch it blurs above the sheet from half covered, on desktop at rest; `useSheetSettled` tells content the slide is done, `useSheetOpen` that it has started to close. Every sheet ends with a Close that shows only on keyboard focus, for screen readers on a phone, which can't swipe |
| `alert-dialog.tsx` | `AlertDialog`, `AlertDialogContent`, … | Only the parts in use are exported (knip); the backdrop is `bg-backdrop`, like the drawer's                                                                                                                                                                                                                                                                           |
| `dialog.tsx`       | `Dialog`, `DialogContent`, …           | `DialogContent` fills the screen, over an opaque `bg-viewer-backdrop`, for the picture viewer                                                                                                                                                                                                                                                                         |
| `popover.tsx`      | `Popover`, `PopoverContent`, …         | Only the parts in use are exported (knip)                                                                                                                                                                                                                                                                                                                             |
| `separator.tsx`    | `Separator`                            | Horizontal only, with no width of its own, so a call site can give it side margins                                                                                                                                                                                                                                                                                    |
| `skeleton.tsx`     | `Skeleton`                             | —                                                                                                                                                                                                                                                                                                                                                                     |
| `toast.tsx`        | `Toasts`                               | Base UI's toast, with a countdown bar, and a place above an open sheet                                                                                                                                                                                                                                                                                                |

### Adding a new one

`pnpm dlx shadcn@latest add <name>` also overwrites or asks to overwrite what the component builds on (`alert-dialog` brings `button.tsx`): answer no. Then, before anything else:

- It writes `import { cn } from "cn"` and adds that package, shadcn's own class merger. Ours is `import { cn } from "~/lib/utils"`: change the import, and take `cn` back out of `package.json` and the lockfile.
- Swap any `group-has-*` it brings: see the rule below.
- Export only the parts in use, or knip fails.

## Tier 2 — Compositions of our own

| File                  | Component                        | For                                                                                                                            |
| --------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `field.tsx`           | `Input`, `Field`, `FormField`, … | Every text field: see below                                                                                                    |
| `alert.tsx`           | `Alert`                          | An error boxed above a form's buttons, announced as it appears                                                                 |
| `radio-pills.tsx`     | `RadioPills`, `RadioPill`        | One choice from a few, as pills. Arrow keys move and pick; stop a pill picking on focus where a choice acts at once            |
| `toggle-pill.tsx`     | `TogglePill`                     | A pill that's on or off. For one choice from several, use `RadioPills`                                                         |
| `reveal-button.tsx`   | `RevealButton`, `RevealGroup`    | A row's actions, shown on hover or focus and always on touch. Name each after its row ("Remove Sam Okafor"), since they repeat |
| `menu-item.tsx`       | `MenuItem`                       | A row in a popover menu                                                                                                        |
| `list-row.tsx`        | `ListRow`                        | A row in People, Settings and a sheet                                                                                          |
| `text-stack.tsx`      | `TextStack`                      | A title over a `hint` line                                                                                                     |
| `section-label.tsx`   | `SectionLabel`                   | A section's heading                                                                                                            |
| `link.tsx`            | `Link`                           | A router link in our colours                                                                                                   |
| `initials-avatar.tsx` | `InitialsAvatar`                 | A person's face                                                                                                                |
| `color-dot.tsx`       | `ColorDot`                       | A list's colour                                                                                                                |

`field.tsx` is the single import for all text-input work in this app:

```ts
import {
  Field,
  FieldLabel,
  FieldDescription,
  FieldError,
  Input,
  Textarea,
  FormField,
} from "~/components/ui/field";
```

- **`Input`** / **`Textarea`** — app-styled underline variants, composed on top of the raw shadcn primitives. Use these everywhere.
- **`Field`** / **`FieldLabel`** / **`FieldError`** / **`FieldDescription`** — Base UI field wrappers for accessible label association.
- **`FormField`** — TanStack Form integration: wraps Field + FieldLabel + FieldError, wired to a `field` from `useForm`.

## Rules

### Never import raw `Input` or `Textarea` from their primitive files

```ts
// ❌ Wrong — box style, no app language
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";

// ✅ Correct — underline style, app-styled
import { Input, Textarea } from "~/components/ui/field";
```

A lint rule enforces this. The only file that may import from `ui/input` or `ui/textarea` directly is `ui/field.tsx` itself.

### When to use Field vs bare Input

| Pattern                                     | When                                                                                                                 |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `FormField` + `Input`                       | TanStack Form field — has label, validation, error display                                                           |
| `Field` + `FieldLabel` + `Input`/`Textarea` | Static labeled field — no TanStack, but needs accessible label                                                       |
| Bare `Input` with `aria-label`              | Inline editing only — label is implicit from surrounding UI (e.g. task title). Suppress lint warning with a comment. |

### No `group-has-*` variants

Tailwind writes `group-has-[…]/name:` as `:is(:where(.group\/name):has(…) *)`, which Chrome can't narrow: every focus move or disabled change restyled the whole page, 7,000+ elements on a long list. Use a variant from `app.css` instead (`task-focus-visible`, `row-focus-visible`, `field-disabled`, `pill-popup-open`, …), or add one there in the same shape. `shadcn add` brings them back, so swap any it adds. A plain `has-[…]:`, with `:has()` on the element itself, is fine.

### Abstractions stay out of the `ui/` folder

`ui/` contains only the primitives and compositions in the tables above, which know nothing about tasks, lists or sync. App-level abstractions (e.g. a `TaskTitleInput` or `SearchField`) go in the parent `components/` folder, not here.
