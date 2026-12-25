import { defineConfig } from "@playwright/test";
import base from "./playwright.config";
import { PRERENDER_PORT } from "./helpers/stack";

export default defineConfig({
  ...base,
  testMatch: ["skeleton.spec.ts", "stale-chunk.spec.ts", "perf.spec.ts", "update-reload.spec.ts"],
  testIgnore: undefined,
  // These need no accounts, and this preview server has no API to make them on
  globalSetup: undefined,
  use: { ...base.use, baseURL: `http://localhost:${PRERENDER_PORT}`, serviceWorkers: "allow" },
  // Both viewports, rather than the main suite's touch specs on mobile
  projects: base.projects?.map((project) => ({ ...project, testMatch: undefined })),
  webServer: {
    // exec, so stopping the server stops vp itself rather than a shell around it
    command: `exec node_modules/.bin/vp preview --port ${PRERENDER_PORT} --strictPort`,
    cwd: "../client",
    url: `http://localhost:${PRERENDER_PORT}`,
    // A server already on this port could be serving an older build
    reuseExistingServer: false,
  },
});
