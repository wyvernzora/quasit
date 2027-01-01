import type { Context, Hono } from "hono";

import { allowed, answer, refuse } from "./answer.js";
import { failures } from "./failures.js";
import { pathOf } from "./request.js";
import type { SavedServices } from "./services.js";
import { wireToldRun } from "./wire/run.js";

/** Whether a conversation is told is for the rule of the reader to say. */
const disclosure = { conversation: true, payloads: true };

const pathParameters = pathOf("readSavedRun");

async function tellRun(c: Context, { runs, mayReadRun, principal, saving }: SavedServices) {
  const mayRead = (runId: string) => mayReadRun(saving.reads, principal, runId);
  const { runId: id } = pathParameters(c) as { readonly runId: string };
  const told = await runs.read({ id }, { mayRead, disclosure });
  // First, since a failure can also say that there is such a run.
  if (!(await mayRead(id))) {
    return refuse(c, failures.run_denied);
  }
  return "failure" in told ? refuse(c, failures[`run_${told.failure}`]) : answer(c, wireToldRun(told));
}

export function oneRunRoutes(app: Hono, services: SavedServices): [string, string][] {
  const path = "/v2/runs/:runId";
  app.get(path, allowed(services, services.mayRead), c => tellRun(c, services));
  return [[path, "GET, HEAD"]];
}
