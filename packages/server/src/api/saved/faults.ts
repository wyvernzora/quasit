import type { MiddlewareHandler } from "hono";
import { matchedRoutes } from "hono/route";

import type { SavedFailure } from "@quasit/api/internal";

import type { SavedServices } from "./services.js";

/** Tells the log of each answer that the server is to blame for: what was asked, with nothing of who asked or was sent. */
export function toldFaults(log: SavedServices["log"]): MiddlewareHandler {
  return async (c, next) => {
    await next();
    if (c.res.status < 500) {
      return;
    }
    const { code } = (await c.res.clone().json()) as SavedFailure;
    if (code === "internal" || code === "unavailable") {
      // The first answers, as `/v2/runs/stats` does before `/v2/runs/:runId`. Before it is only what sees every request.
      const route = matchedRoutes(c).find(({ path }) => path !== "/*")?.path ?? "";
      log({ level: "error", msg: "request failed", method: c.req.method, route, code });
    }
  };
}
