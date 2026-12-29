import type { Context } from "hono";

import { parseOverlay } from "@quasit/catalog";
import { codes, QuasitError } from "@quasit/core";

import { fail } from "../api/failure.js";
import { taskFormats } from "../server/drivers.js";

/**
 * Why the catalog refuses `overlay` with the server's task formats and its default limits, or undefined when it accepts
 * it. The rule names a path, never a file's text. Whether the workspace loads under the overlay is not asked.
 */
export function overlayFault(overlay: unknown) {
  try {
    parseOverlay(overlay, taskFormats);
  } catch (error) {
    if (error instanceof QuasitError && error.code === codes.invalid) {
      return error.message;
    }
    throw error;
  }
  return undefined;
}

/**
 * The overlay a request body carries as its `overlay` member, an empty one without it, or the answer that refuses it.
 * Without `--overlays` a body with the member is refused as `overlays_off` before the overlay is read. An overlay the
 * catalog refuses is answered with the catalog's message, which names the path at fault and quotes nothing else.
 */
export function requestOverlay(c: Context, body: Readonly<Record<string, unknown>>, allowed: boolean) {
  const given = Object.hasOwn(body, "overlay");
  if (given && !allowed) {
    return fail(c, "overlays_off");
  }
  try {
    return { overlay: parseOverlay(given ? body.overlay : {}, taskFormats) };
  } catch (error) {
    if (!(error instanceof QuasitError)) {
      throw error;
    }
    return error.code === codes.invalid
      ? c.json({ code: error.code, message: error.message }, 400)
      : fail(c, error.code);
  }
}
