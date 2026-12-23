import type { Context, Hono } from "hono";

import type { OverlayCatalog } from "@quasit/catalog";
import { codes, QuasitError } from "@quasit/core";
import { checkLimits } from "@quasit/driver-typescript";

import { failure } from "./api-failure.js";
import { bounded } from "./check-queue.js";
import { workspaceTree } from "./workspace-tree.js";

export interface FilesRoute {
  readonly overlaid: OverlayCatalog["overlaid"];
  /** Whether a request may carry an overlay, as `--overlays` allows. */
  readonly overlays: boolean;
  /** How long reading the workspace may take, a check's deadline unless given. */
  readonly timeoutMs?: number;
}

/**
 * The workspace's task files, waited for within a check's deadline and while the client stays, with whether overlays
 * are allowed. The catalog's read cannot be stopped, so one past the deadline runs on and is dropped. A workspace the
 * catalog refuses is answered with the catalog's message, as an overlay it refuses is.
 */
export async function filesAnswer(c: Context, { overlaid, overlays, timeoutMs = checkLimits.timeoutMs }: FilesRoute) {
  try {
    const tree = await bounded(Date.now() + timeoutMs, c.req.raw.signal, () => workspaceTree(overlaid));
    return c.json({ ...tree, overlays });
  } catch (error) {
    if (error instanceof QuasitError && error.code === codes.invalid)
      return c.json({ code: error.code, message: error.message }, 400);
    return failure(c, error);
  }
}

/** `GET /files` answers every file an overlay may replace, as the server reads them now. */
export function filesRoute(app: Hono, route: FilesRoute) {
  app.get("/files", c => filesAnswer(c, route));
}
