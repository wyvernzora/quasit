import type { Context, Hono } from "hono";

import type { StartCompleted, WorkspaceHeads } from "@quasit/api/internal";

import { acceptStart } from "../../saved/start/command/accept.js";
import type { StartOutcome } from "../../saved/start/outcome.js";
import { requestStart } from "../../saved/start/request.js";
import { readHeads } from "../../store/saved/draft/heads.js";

import { allowed, answer, refuse, wireHeads } from "./answer.js";
import { failures } from "./failures.js";
import { bodyInput } from "./request.js";
import type { SavedServices } from "./services.js";

type Obstacle = Extract<StartOutcome, { readonly state: "rejected" }>["refusals"][number];

const wireObstacle = ({ code, kind, id, tool }: Obstacle) => ({ code, kind, id, ...(tool !== undefined && { tool }) });

/** Tells what became of a request to start a run, with the heads as they are now. */
export function toldStart(c: Context, outcome: StartOutcome, heads: WorkspaceHeads) {
  const { state, requestId } = outcome;
  switch (state) {
    case "completed": {
      const { runId } = outcome.result;
      return answer(c, { state, requestId, result: { runId }, heads } satisfies StartCompleted);
    }
    case "pending":
      return answer(c, { state, requestId, heads }, 202);
    case "refused":
      return refuse(c, failures[outcome.reason]);
    case "rejected":
      return refuse(c, { code: "rejected", refusals: outcome.refusals.map(wireObstacle) });
    case "unavailable":
      return refuse(c, failures[`start_${outcome.reason}`]);
  }
}

export function runRoutes(app: Hono, services: SavedServices): [string, string] {
  const path = "/v2/runs";
  const { reader, principal, installationId, starting, saving } = services;
  app.post(path, allowed(services, services.mayStart), async c => {
    const command = await acceptStart(reader, bodyInput(c), { principal, installationId });
    const outcome = await requestStart(starting, command);
    return toldStart(c, outcome, wireHeads(await readHeads(saving.reads)));
  });
  return [path, "POST"];
}
