import { createRequire } from "node:module";

import type { Hono } from "hono";

import { checked } from "../request/check.js";

/**
 * The server package's version, read once from its own `package.json`, which sits one directory above the built module:
 * beside `dist` in the repository, and at `/app/package.json` in the container image, where the package is deployed.
 */
const { version } = createRequire(import.meta.url)("../../package.json") as { version: string };

/** `GET /server` answers the version and nothing else, whatever the workspace. Returns its path and methods. */
export function serverRoute(app: Hono): [string, string] {
  app.get("/server", checked("readServer"), c => c.json({ version }));
  return ["/server", "GET, HEAD"];
}
