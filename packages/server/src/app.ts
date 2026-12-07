import { OpenAPIHono } from "@hono/zod-openapi";
import { HTTPException } from "hono/http-exception";
import { compress } from "hono/compress";
import { secureHeaders } from "hono/secure-headers";
import { bodyLimit } from "hono/body-limit";
import { CSP_HEADER, contentSecurityPolicy } from "@newtab-todo/shared/csp";
import { EVENTS_PATH } from "@newtab-todo/shared/constants";
import { authRoutes } from "./routes/auth";
import { taskRoutes } from "./routes/tasks";
import { categoryRoutes } from "./routes/categories";
import { noteRoutes } from "./routes/notes";
import { messageRoutes } from "./routes/messages";
import { threadReadRoutes } from "./routes/thread-reads";
import { pushRoutes } from "./routes/push";
import { eventsRoute } from "./routes/events";
import { streamTicketRoutes } from "./routes/stream-ticket";
import { inviteRoutes } from "./routes/invites";
import { contactRoutes } from "./routes/contacts";
import { notificationRoutes } from "./routes/notifications";
import { deployRoutes } from "./routes/deploy";
import { configRoutes } from "./routes/config";
import { metricRoutes } from "./routes/metrics";
import { attachmentRoutes } from "./routes/attachments";
import { mcpTokenRoutes } from "./routes/mcp-tokens";
import { mountMcp } from "./mcp/route";
import { widgetRoutes } from "./routes/widget";
import { isAllowedOrigin, parseAllowedOrigins } from "./origins";
import { rejectInvalidInput } from "./routes/openapi-schemas";
import { LoggedHTTPException } from "./db/errors";
import { storage } from "./storage";
import { androidAssetLinks } from "./asset-links";
import { SHARED_TEXT_FIELDS } from "@newtab-todo/shared/share-target";

const app = new OpenAPIHono({ defaultHook: rejectInvalidInput });

// Above the largest request the app makes, a list's delete naming the most tasks it names and the
// longest task or note (shared/field-limits.ts), as app.test.ts checks
export const MAX_BODY_BYTES = 256 * 1024;

app.onError((err, c) => {
  if (err instanceof LoggedHTTPException)
    console.warn(`[${err.status}] ${c.req.method} ${c.req.path}: ${err.detail}`);
  if (err instanceof HTTPException) {
    return c.json({ error: err.message }, err.status);
  }
  // Drizzle wraps the driver's error, so the SQLITE_CONSTRAINT code and "FOREIGN KEY" message
  // live on err.cause. 422 is non-retriable on the client (assertOk treats any 4xx that way),
  // so the mutation is dropped rather than retried forever.
  const cause = err.cause;
  const constraint =
    cause instanceof Error &&
    "code" in cause &&
    (cause as { code: string }).code === "SQLITE_CONSTRAINT" &&
    cause.message;
  if (constraint && constraint.includes("FOREIGN KEY")) {
    console.error("[db] FK constraint failed:", constraint);
    return c.json({ error: "Part of this no longer exists, so it wasn't saved." }, 422);
  }
  if (constraint && constraint.includes("CHECK")) {
    console.error("[db] CHECK constraint failed:", constraint);
    return c.json({ error: "That change isn't one the app can save." }, 422);
  }
  console.error(err);
  return c.json({ error: "Something went wrong on the server. Try again." }, 500);
});

// Buffered compression would keep SSE chunks from flushing to the client
app.use("*", async (c, next) => {
  if (c.req.path === EVENTS_PATH) return next();
  return compress()(c, next);
});

app.use(
  "*",
  secureHeaders({
    xFrameOptions: "DENY",
    strictTransportSecurity: "max-age=63072000; includeSubDomains; preload",
  }),
);

const policy = contentSecurityPolicy(storage ? process.env.AWS_ENDPOINT_URL_S3 : undefined);

app.use("*", async (c, next) => {
  c.header(CSP_HEADER, policy);
  await next();
});

const allowedOrigins = parseAllowedOrigins(process.env.ALLOWED_ORIGINS);

// Set BEFORE next() so error responses have them too: when a route throws, onError()'s c.json()
// picks up the headers already set, but code after next() is never reached.
// No Allow-Credentials: see extractToken.
app.use("*", (c, next) => {
  c.header("Vary", "Origin", { append: true });
  const origin = c.req.header("origin");
  if (origin && isAllowedOrigin(origin, allowedOrigins)) {
    c.header("Access-Control-Allow-Origin", origin);
    c.header("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS");
    c.header(
      "Access-Control-Allow-Headers",
      "Content-Type,Authorization,X-Client-Id,X-Device-Id,Mcp-Protocol-Version,Mcp-Session-Id,Mcp-Method,Mcp-Name",
    );
    c.header("Access-Control-Expose-Headers", "*");
    c.header("Access-Control-Max-Age", "86400");
  }
  return next();
});

app.options("*", (c) => c.body(null, 204));

// The PWA's share target, when no worker answers it (its site data cleared): the text goes on to
// the page in the address. Files need the worker, which keeps them on the device, so a share too
// big to read here just opens the app. Ahead of the limit below, which answers in JSON.
app.post(
  "/share",
  bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.redirect("/", 303) }),
  async (c) => {
    const body = await c.req.parseBody().catch(() => ({}));
    const text = new URLSearchParams();
    for (const [name, value] of Object.entries(body))
      if (SHARED_TEXT_FIELDS.some((field) => field === name) && typeof value === "string")
        text.set(name, value);
    return c.redirect(`/share?${text}`, 303);
  },
);

// After CORS, so an extension is shown this answer rather than a CORS failure
app.use(
  "*",
  bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json({ error: "That's too much to save in one go." }, 413),
  }),
);

app.get("/health", (c) => c.json({ ok: true }));

// Ahead of mountMcp's catch-all for /.well-known/*
const assetLinks = androidAssetLinks(process.env);
app.get("/.well-known/assetlinks.json", (c) =>
  assetLinks ? c.json(assetLinks) : c.json({ error: "Not found" }, 404),
);

const api = app
  .route("/api/config", configRoutes)
  .route("/api/auth", authRoutes)
  .route("/api/tasks", taskRoutes)
  .route("/api/categories", categoryRoutes)
  .route("/api/notes", noteRoutes)
  .route("/api/messages", messageRoutes)
  .route("/api/thread-reads", threadReadRoutes)
  .route("/api/attachments", attachmentRoutes)
  .route("/api/push", pushRoutes)
  .route(EVENTS_PATH, eventsRoute)
  .route(`${EVENTS_PATH}/ticket`, streamTicketRoutes)
  .route("/api/invites", inviteRoutes)
  .route("/api/contacts", contactRoutes)
  .route("/api/notifications", notificationRoutes)
  .route("/api/deploy", deployRoutes)
  .route("/api/metrics", metricRoutes)
  .route("/api/mcp/tokens", mcpTokenRoutes)
  .route("/api/widget", widgetRoutes);

app.doc("/api/openapi.json", {
  openapi: "3.0.0",
  info: { title: "NewTab Todo API", version: "1.0.0" },
});

mountMcp(app);

// Nothing else shows a request for a route the API doesn't have: a client with a wrong path, or one
// newer or older than this server. 501, not 404, which routes answer for a row that isn't there and
// clients act on: a client retries a 5xx, so an upload waits for a server that has the route.
app.all("/api/*", (c) => {
  throw new LoggedHTTPException(
    501,
    "This server doesn't support that yet, or no longer does. The app or the server may be out of date.",
    `no route for ${c.req.method} ${c.req.path}`,
  );
});

export type AppType = typeof api;
export default app;
