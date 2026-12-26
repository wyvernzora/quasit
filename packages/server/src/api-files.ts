import type { Context, Hono } from "hono";

import type { OverlayCatalog } from "@quasit/catalog";
import { codes, QuasitError } from "@quasit/core";
import { checkLimits } from "@quasit/driver-typescript";

import { fail, failure } from "./api-failure.js";
import { bounded } from "./check-queue.js";
import { workspaceTree } from "./workspace-tree.js";

export interface FilesRoute {
  readonly overlaid: OverlayCatalog["overlaid"];
  /** Whether a request may carry an overlay, as `--overlays` allows. */
  readonly overlays: boolean;
  /** How long reading the workspace may take, a check's deadline unless given. */
  readonly timeoutMs?: number;
  /** The working tree that `POST /files` writes into, as `--save` allows. Without it, a save is refused. */
  readonly save?: string;
  /** Work out the settings again over the tasks a save has written, which never rejects. */
  readonly saved?: () => Promise<void>;
}

/**
 * The workspace's task files, waited for within a check's deadline and while the client stays, with whether overlays
 * and saves are allowed. The catalog's read cannot be stopped, so one past the deadline runs on and is dropped. A
 * workspace the catalog refuses is answered with the catalog's message, as an overlay it refuses is. With `saved` the
 * files are read back after a save has written, so any failure is the server's own.
 */
export async function filesAnswer(c: Context, route: FilesRoute, saved = false) {
  const { overlaid, overlays, timeoutMs = checkLimits.timeoutMs } = route;
  try {
    const tree = await bounded(Date.now() + timeoutMs, c.req.raw.signal, () => workspaceTree(overlaid));
    return c.json({ ...tree, overlays, save: route.save !== undefined });
  } catch (error) {
    // After a save has written, a failure to read the files back must not read as a refusal that wrote nothing.
    if (saved) return fail(c, codes.internal);
    if (error instanceof QuasitError && error.code === codes.invalid)
      return c.json({ code: error.code, message: error.message }, 400);
    return failure(c, error);
  }
}

/** `GET /files` answers every file an overlay may replace, as the server reads them now. */
export function filesRoute(app: Hono, route: FilesRoute) {
  app.get("/files", c => filesAnswer(c, route));
}
