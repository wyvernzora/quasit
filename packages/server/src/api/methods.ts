import type { Env, Hono } from "hono";

import { fail } from "./failure.js";
import type { RoutePaths } from "./route-groups.js";

/** Refuse each method that a known path has no route for, naming those it has. Call it after the routes. */
export function refuseOtherMethods<E extends Env>(app: Hono<E>, paths: RoutePaths) {
  for (const [path, allow] of paths) {
    app.all(path, c => {
      c.header("Allow", allow);
      return fail(c, "method_not_allowed");
    });
  }
}
