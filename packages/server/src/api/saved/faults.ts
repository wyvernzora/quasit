import type { MiddlewareHandler } from "hono";
import { routePath } from "hono/route";

import type { SavedFailure } from "@quasit/api/internal";

import type { SavedServices } from "./services.js";

const faults: ReadonlySet<string> = new Set<SavedFailure["code"]>(["internal", "unavailable"]);

/** Tells the log of each answer that the server is to blame for: what was asked, with nothing of who asked or was sent. */
export function toldFaults(log: SavedServices["log"]): MiddlewareHandler {
  return async (c, next) => {
    await next();
    if (c.res.status < 500) {
      return;
    }
    const { code } = (await c.res.clone().json()) as SavedFailure;
    if (faults.has(code)) {
      log({ level: "error", msg: "request failed", method: c.req.method, route: routePath(c, -1), code });
    }
  };
}
