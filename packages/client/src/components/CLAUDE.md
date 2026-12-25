# Components

- **`ui/`** — primitives and small compositions (button, field, checkbox, drawer, etc.): see `ui/CLAUDE.md` before adding or updating one
- **Top-level** — app components (TaskList, TaskItem, TaskDetail, AddTaskInput, SyncSettings)
- **`TaskDetail`** opens in `task/task-sheet.tsx`, a `Drawer` from `ui/drawer.tsx` (Base UI)

## Styling

- **`tailwind-variants`**: Use `tv()` + `cn()`. Do NOT use CVA, clsx, or tailwind-merge directly.
- **shadcn/ui**: Uses **Base UI** (base-ui.com, from MUI team), NOT Radix. Use `render`, NOT `asChild`.
