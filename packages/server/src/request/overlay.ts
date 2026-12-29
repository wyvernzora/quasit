import type { Context, MiddlewareHandler } from "hono";

import { parseOverlay } from "@quasit/catalog";
import { codes, QuasitError } from "@quasit/core";

import { fail } from "../api/failure.js";
import { jsonBody } from "../runs/request.js";
import { taskFormats } from "../server/drivers.js";

import { isObject } from "./test-plan.js";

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
 * Without `--overlays`, refuses a body that holds an overlay as `overlays_off`, one that holds anything else too only
 * with `amongOthers`. It comes before the API document's check, which would refuse an overlay of the wrong shape as
 * `invalid`.
 */
export function overlaysAllowed(allowed: boolean, { amongOthers = false } = {}): MiddlewareHandler {
  return async (c, next) => {
    const body = allowed ? undefined : await jsonBody(c);
    const carries = isObject(body) && Object.hasOwn(body, "overlay");
    return carries && (amongOthers || Object.keys(body).length === 1) ? fail(c, "overlays_off") : next();
  };
}

/**
 * The overlay a request body carries as its `overlay` member, an empty one without it, or the answer that refuses it.
 * Without `--overlays` a body with the member is refused as `overlays_off` before the overlay is read.
 */
export function requestOverlay(c: Context, body: Readonly<Record<string, unknown>>, allowed: boolean) {
  if (Object.hasOwn(body, "overlay") && !allowed) {
    return fail(c, "overlays_off");
  }
  return catalogOverlay(c, body.overlay);
}

/**
 * An overlay by the catalog's rules, an empty one when none is given, or the answer that refuses it with the catalog's
 * message, which names the path at fault and quotes nothing else.
 */
export function catalogOverlay(c: Context, overlay: unknown = {}) {
  try {
    return { overlay: parseOverlay(overlay, taskFormats) };
  } catch (error) {
    if (!(error instanceof QuasitError)) {
      throw error;
    }
    return error.code === codes.invalid
      ? c.json({ code: error.code, message: error.message }, 400)
      : fail(c, error.code);
  }
}
