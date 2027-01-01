import type { Hono } from "hono";

import type { ReadSavedRunStatsParams, SpentTokens } from "@quasit/api/internal";
import { codes, QuasitError } from "@quasit/core";

import { toldHours } from "../../engine/token-counts.js";

import { allowed, answer, refuse } from "./answer.js";
import { failures } from "./failures.js";
import { queryOf } from "./request.js";
import type { SavedServices } from "./services.js";

const statsParameters = queryOf("readSavedRunStats");

/** They come before the route of one run, which would answer them otherwise. No run has such an ID. */
export function figureRoutes(app: Hono, services: SavedServices): [string, string][] {
  const stats = "/v2/runs/stats";
  app.get(stats, allowed(services, services.mayRead), async c => {
    const asked = statsParameters(c) as ReadSavedRunStatsParams;
    try {
      return answer(c, await services.runs.stats({ asked, to: Date.now(), signal: c.req.raw.signal }));
    } catch (error) {
      if (error instanceof QuasitError && error.code === codes.limit) {
        return refuse(c, failures.too_many_runs);
      }
      throw error;
    }
  });
  const tokens = "/v2/runs/tokens";
  app.get(tokens, allowed(services, services.mayRead), async c => {
    const { from, to } = toldHours(Date.now());
    const hours = await services.runs.tokens(from, to);
    const told = { from: new Date(from).toISOString(), to: new Date(to).toISOString(), hours };
    return answer(c, told satisfies SpentTokens);
  });
  return [
    [stats, "GET, HEAD"],
    [tokens, "GET, HEAD"],
  ];
}
