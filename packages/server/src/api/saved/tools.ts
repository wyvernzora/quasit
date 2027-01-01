import type { Hono } from "hono";

import type { Asking } from "../guard.js";

import { allowed, answer } from "./answer.js";
import { inTime } from "./deadline.js";
import type { SavedServices } from "./services.js";

export function toolRoutes(app: Hono<Asking>, services: SavedServices): [string, string] {
  const path = "/v2/tools";
  app.get(path, allowed(services, services.mayRead), async c =>
    answer(c, await inTime(c.req.raw.signal, services.tools)),
  );
  return [path, "GET, HEAD"];
}
