import type { Context, Hono } from "hono";

import type { ListSavedRunsParams, SavedRunPage, StartCompleted, WorkspaceHeads } from "@quasit/api/internal";

import { readCursor, writeCursor } from "../../runs/list.js";
import { acceptStart } from "../../saved/start/command/accept.js";
import type { StartOutcome } from "../../saved/start/outcome.js";
import { requestStart } from "../../saved/start/request.js";
import { readHeads } from "../../store/saved/draft/heads.js";
import type { Asking } from "../guard.js";

import { allowed, answer, refuse, wireHeads } from "./answer.js";
import { inTime } from "./deadline.js";
import { failures } from "./failures.js";
import { bodyInput, FormRefusal, queryOf } from "./request.js";
import type { SavedServices } from "./services.js";
import { wireRun } from "./wire/run.js";

type Obstacle = Extract<StartOutcome, { readonly state: "rejected" }>["refusals"][number];

const wireObstacle = ({ code, kind, id, tool, pointer, message }: Obstacle) => ({
  ...{ code, kind, id },
  ...(tool !== undefined && { tool }),
  ...(pointer !== undefined && { pointer }),
  ...(message !== undefined && { message }),
});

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

const listParameters = queryOf("listSavedRuns");

/** What a `Date` holds, in milliseconds. */
const latestTime = 8.64e15;

function placeOf(cursor: string) {
  const [createdAt = NaN, id = ""] = readCursor(cursor) ?? [];
  if (!Number.isInteger(createdAt) || createdAt < 0 || createdAt > latestTime) {
    throw new FormRefusal("malformed");
  }
  return { createdAt, id };
}

async function runPage(
  { list }: SavedServices["runs"],
  asked: ListSavedRunsParams,
  leaving: AbortSignal,
): Promise<SavedRunPage> {
  const { limit = 50, status, after, ...filters } = asked;
  const query = {
    ...{ limit, asked: filters },
    ...(status && { status }),
    ...(after !== undefined && { after: placeOf(after) }),
  };
  const { runs, next } = await inTime(leaving, signal => list({ ...query, signal }));
  return { runs: runs.map(wireRun), ...(next && { next: writeCursor([next.createdAt, next.id]) }) };
}

export function runRoutes(app: Hono<Asking>, services: SavedServices): [string, string] {
  const path = "/v2/runs";
  const { reader, installationId, starting, saving } = services;
  app.get(path, allowed(services, services.mayRead), async c =>
    answer(c, await runPage(services.runs, listParameters(c) as ListSavedRunsParams, c.req.raw.signal)),
  );
  app.post(path, allowed(services, services.mayStart), async c => {
    const command = await acceptStart(reader, bodyInput(c), { principal: c.var.principal, installationId });
    const outcome = await requestStart(starting, command);
    return toldStart(c, outcome, wireHeads(await readHeads(saving.reads)));
  });
  return [path, "GET, HEAD, POST"];
}
