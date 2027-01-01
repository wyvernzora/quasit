import type { Context, Hono } from "hono";

import type { Asking } from "../guard.js";

import { allowed, answer, refuse } from "./answer.js";
import { inTime } from "./deadline.js";
import { failures } from "./failures.js";
import { pathOf } from "./request.js";
import type { SavedServices } from "./services.js";
import { wireTestResult } from "./wire/test-result.js";

const pathParameters = pathOf("readTestResult");

async function tellResult(c: Context<Asking>, { runs, mayReadRun, saving }: SavedServices) {
  const { runId } = pathParameters(c) as { readonly runId: string };
  const mayRead = () => mayReadRun(saving.reads, c.var.principal, runId);
  const told = await inTime(c.req.raw.signal, async signal => {
    if (!(await mayRead())) {
      return { failure: "denied" } as const;
    }
    signal.throwIfAborted();
    const result = await runs.testResult(runId, signal);
    signal.throwIfAborted();
    // Also of a failure, which can say that there is such a run.
    return (await mayRead()) ? result : ({ failure: "denied" } as const);
  });
  return "failure" in told ? refuse(c, failures[`run_${told.failure}`]) : answer(c, wireTestResult(told));
}

export function testResultRoutes(app: Hono<Asking>, services: SavedServices): [string, string] {
  const path = "/v2/runs/:runId/test-result";
  app.get(path, allowed(services, services.mayRead), c => tellResult(c, services));
  return [path, "GET, HEAD"];
}
