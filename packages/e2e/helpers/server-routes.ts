import { expect, type BrowserContext } from "@playwright/test";

const loadServer = async () => {
  // The database client refuses to load without an address. Nothing here asks it anything.
  process.env.TURSO_DATABASE_URL ??= "http://127.0.0.1:0";
  // Dynamic, so the address above is set first
  const { default: app } = await import("@newtab-todo/server/app");
  return app;
};
let server: ReturnType<typeof loadServer> | undefined;

/** Answers from the server's own router, so a route it gains, moves or loses is known here too. */
export const serverRoutes = async () => {
  const { router } = await (server ??= loadServer());
  return {
    // Middleware, and the 501 for a path no route has, are registered for all methods
    has: (method: string, path: string) =>
      router.match(method, path)[0].some(([[, route]]) => route.method !== "ALL"),
  };
};

/** Fails the test on a request the server has no route for, even one the test answers itself. */
export const watchRoutes = async (context: BrowserContext) => {
  const routes = await serverRoutes();
  const unknown = new Set<string>();
  context.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/") && !routes.has(request.method(), pathname))
      unknown.add(`${request.method()} ${pathname}`);
  });
  return () => expect([...unknown], "requests the server has no route for").toEqual([]);
};
