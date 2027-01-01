import { onTestFinished } from "vitest";

import { evaluateRun, type EvaluationHost, type Journal, type JsonObject } from "@quasit/core";
import { createTypeScriptDriver } from "@quasit/driver-typescript";

import { recordedTools } from "../../../dist/durable/discovery/sources.js";
import { openSavedRun } from "../../../dist/durable/frames/saved-run/argument.js";
import type { SavedRunBody } from "../../../dist/durable/frames/saved-run/body.js";
import type { Listing } from "../../../dist/durable/frames/kinds.js";
import type { SavedEnvelope } from "../../../dist/saved/load/envelope.js";
import type { LoadedSavedRun } from "../../../dist/saved/load/run.js";
import type { Start } from "../../../src/saved/start/start.js";
import { builtRing } from "../durable/built-ring.js";

import type { StartingWorkspace } from "./starting.js";

/** Admit and queue a run, and open the argument that its body would be given. */
export async function queuedArgument({ admit, prepared }: StartingWorkspace, start: Start): Promise<SavedRunBody> {
  const run = await prepared(start);
  const admitted = await admit(run);
  if (admitted.state !== "admitted") {
    throw new Error("Not admitted: " + admitted.state);
  }
  return openSavedRun(run.admission.id, run.sealed, builtRing);
}

/** Keeps nothing. */
const journal = (): Journal => ({
  saved: new Map(),
  name: step => JSON.stringify(step),
  record: async (_position, _name, _step, write) => {
    const at = Date.now();
    return { ...(await write(at)), at };
  },
});

/** Have core carry out the root of a loaded run, with these in place of what its tools do. */
export async function carriedOut(
  { task, input, limits, test }: SavedEnvelope,
  { tasks, graph, terms }: LoadedSavedRun,
  listing: readonly Listing[],
  decorateEdge: NonNullable<EvaluationHost["decorateEdge"]>,
): Promise<JsonObject> {
  const driver = createTypeScriptDriver({ timeoutMs: 60_000 });
  onTestFinished(() => driver.close());
  const host = {
    tasks,
    limits,
    drivers: { typescript: driver },
    ...recordedTools(graph, terms, listing),
    decorateEdge,
  };
  const plan = test && { test: { live: test.live, answers: test.answers } };
  return evaluateRun(host, { task, input, ...plan }, journal()).result;
}
