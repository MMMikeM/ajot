/** Runs with different slots have their own ports and containers, so they can go side by side */
export const SLOT = Number(process.env.E2E_SLOT ?? 0);
const portFor = (port: number) => port + SLOT * 10;

/** Clear of the usual dev servers on 3000 and 5173 */
export const API_PORT = portFor(3180);
export const CLIENT_PORT = portFor(5180);
/** The S3 emulator's, which the preview server's policy names as the bucket's origin */
export const S3_PORT = portFor(3181);
export const S3_URL = `http://127.0.0.1:${S3_PORT}`;
/** For the specs that need the build's service worker */
export const PREVIEW_PORT = portFor(4175);
export const PRERENDER_PORT = portFor(4174);

export const BASE_URL = process.env.BASE_URL || `http://localhost:${CLIENT_PORT}`;
/** The API itself, past the preview server's proxy, for the server's own headers */
export const API_URL = `http://localhost:${API_PORT}`;
