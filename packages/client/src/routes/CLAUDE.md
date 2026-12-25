# Routes

TanStack Router file-based routes.

## Module graph boundary (prerender safety)

The shell prerender evaluates the root route's module graph. Any static import chain that reaches `localStorage` or `IndexedDB` crashes the prerender. Current strategy:

- `AddTaskInput` — safe to static import (pure component, no store deps)
- `SyncSettings` — static import; its chain (stores → auth-token → localStorage) guards every module-level access, and it renders inside `ClientOnly`
- `SyncHint` and `addTask` (`lib/actions.ts`) — static imports, on the same terms
- `CategoryMobileSheet` and `TaskDetail` — `lazy()`, but for the size of the first load, not for the prerender

The list layout (`_list.tsx`, with `/` and `/task/$taskId` under it in `_list/`) is static, not `.lazy`: every new tab opens on it, and lazy loading it made the task list wait for a second round of chunk loading (about 10ms at 4× CPU in `startup-bench.ts`). Its import graph therefore runs in the prerender too.

Any new module with module-level `localStorage`/`window` access must guard with `typeof localStorage !== 'undefined'` — the SSR prerender runs in Node.js where these globals don't exist.

Anything that renders from a device's stores goes inside TanStack Router's `ClientOnly`, with a fallback the prerender can draw, to prevent hydration mismatches.

## Layout

Nested routes live in folders, with a layout as the file named after its folder, never `route.tsx`. The list page is the pathless `_list.tsx` layout, so an open task (`/task/$taskId`) sheets over the list without remounting it. The open list stays on the device rather than in the URL; `/list/$listId` switches to one and lands on `/`. Search is the same shape, lazy: `search.lazy.tsx` holds the field, query and results, and `/search/task/$taskId` sheets a task over them, so closing it keeps the query. So is a person's page: People is `people/index.lazy.tsx`, so it isn't the person's layout, and `people/$userId.lazy.tsx` sheets `/people/$userId/task/$taskId` over their conversations. All three sheets are `TaskSheet`, rendered by the layout beside its `<Outlet />`: the `$taskId` routes render nothing, since Back removes a route at once and a sheet inside it would go before it could slide away. `TaskSheet` opens and closes with the address. `/share` is the installed PWA's share target (the manifest's `share_target`, Android Chromium), for text, links and any files, and where the extension's "Add and open in Ajot…" menu item lands. Its background keeps what was clicked the same way, an image as its file, then opens `index.html#/share?id=…`. Android posts the share; the worker (`sw.ts`) keeps it on the device (`lib/share-store.ts`) and redirects to `/share?id=…`, offline too. The route adds it in `beforeLoad` (`lib/add-share.ts`): the task to the Inbox, then each file to the upload queue, forgetting the share only once all are queued, then redirects to the task's sheet, replacing itself in history so Back can't add it twice. A share left unfinished, by a page closed partway or waiting for a sign-in, is finished at the next open or sign-in, in the PWA and the extension. Text alone can still arrive in the address: from an install made before files could be shared, from the worker when it can't keep a share, and from the server's `POST /share` when no worker answers.

Layout, heading, input, and settings live in the root `component` — they're shared chrome, not route-specific. Route components render into `<Outlet />`.

## Component conventions

- **One exported component per file.** Don't co-export multiple components from the same file. Helper components that are only used internally (e.g. DnD wrappers) may live in the same file but must not be exported.
- **Exported React components must be function declarations, not arrow expressions.** Use `export function Foo()` not `export const Foo = () =>`. This applies to all exported components only.
