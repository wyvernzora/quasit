import type { JsonObject } from "@quasit/core";

import { evaluatingBody, type PreparedRun } from "../../../dist/durable/evaluation.js";
import { openFrame, sealFrame } from "../../../dist/durable/frames/seal.js";
import type { ReadSchedule } from "../../../dist/durable/journal/saved-steps.js";
import type { RunBody } from "../../../dist/durable/workflow.js";

import { bare } from "./bare.ts";
import { builtRing } from "./built-ring.ts";
import { events, prepared } from "./world.ts";

const envelopeHead = { kind: "envelope", path: "0" } as const;
const sealingFor = (id: string) => ({ keys: builtRing, lineage: id, maxBytes: 1_000_000 });

/** The input of a run that evaluates a task. `maxBytes` in the task's own input is the run's limit. */
export const envelopeOf = (id: string, task: string, input: JsonObject) =>
  sealFrame(envelopeHead, { task, input, ...bare }, sealingFor(id));

/** How the runs that a test of this process prepares itself are prepared, by their ID. */
export const preparing = new Map<string, (envelope: string) => Promise<PreparedRun>>();

export const isEnvelope = (input: string) => input.startsWith("{");

/** What the root answered, from the result of its run. */
export async function outputOf(id: string, result: unknown) {
  const close = await openFrame(result, { kind: "close", path: "0" }, sealingFor(id));
  return close.status === "succeeded" ? close.output : undefined;
}

/** The body of evaluated runs, which logs to the console and notes what it throws towards the library. */
export function evaluatedBody(database: string, schedule?: ReadSchedule): RunBody {
  const body = evaluatingBody({
    keys: builtRing,
    prepare: async (id, envelope) => {
      const own = preparing.get(id);
      if (own) {
        return own(envelope);
      }
      const { task, input } = await openFrame(envelope, envelopeHead, sealingFor(id));
      return prepared(database, id, { task, input }, input.maxBytes as number | undefined);
    },
    log: entry => {
      console.log(JSON.stringify(entry));
    },
    ...(schedule && { schedule }),
  });
  return async (...given) => {
    try {
      return await body(...given);
    } catch (error) {
      events.push(`threw ${String(error)}`);
      throw error;
    }
  };
}
