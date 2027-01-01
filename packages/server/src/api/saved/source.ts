import type { Hono } from "hono";

import type { ObjectId } from "../../saved/identity/ids.js";
import type { Asking } from "../guard.js";

import { allowed, answer, refuse } from "./answer.js";
import { inTime } from "./deadline.js";
import { failures } from "./failures.js";
import { pathOf } from "./request.js";
import { wireTask } from "./selection.js";
import type { SavedServices } from "./services.js";

const pathParameters = pathOf("readRunSource");

/** The first two are told alike, so that nobody learns of a run that they may not see. */
const unproven = {
  refused: failures.run_denied,
  deleted: failures.run_denied,
  unavailable: failures.run_unavailable,
  damaged: failures.run_damaged,
} as const;

/** One task of a run, without the case that the run is a test of, which whoever may see the run is not told here. */
export function sourceRoutes(app: Hono<Asking>, services: SavedServices): [string, string] {
  const path = "/v2/runs/:runId/source/:taskId";
  const { runs, mayReadRun, saving } = services;
  app.get(path, allowed(services, services.mayRead), async c => {
    const { runId, taskId } = pathParameters(c) as { readonly runId: string; readonly taskId: ObjectId };
    const mayRead = (run: string) => mayReadRun(saving.reads, c.var.principal, run);
    // The reader asks `mayRead` before it reads and again before it answers.
    const source = await inTime(c.req.raw.signal, () => runs.source({ runId, taskId, mayRead }));
    if (source.state !== "proven") {
      return refuse(c, unproven[source.state]);
    }
    const { selected, written } = source.task;
    return answer(c, wireTask({ ...written, id: selected.id, version: selected.version }));
  });
  return [path, "GET, HEAD"];
}
