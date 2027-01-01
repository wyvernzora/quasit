import { createHash } from "node:crypto";
import { setImmediate } from "node:timers/promises";

import type { JsonObject, TaskManifest } from "@quasit/core";

import { WorkflowProblem } from "../../../workflows/check.js";
import { fixedInput } from "../../../workflows/input.js";
import type { SavedWorkflow } from "../settings/form.js";

import type { LiveTasks } from "./live-tasks.js";

export const problem = (code: string, field: string, rule: string) => new WorkflowProblem(code, field, rule);

/** The code of the rule that `read` throws, if it does. */
export function brokenRule(read: () => unknown): string | undefined {
  try {
    read();
    return undefined;
  } catch (error) {
    if (error instanceof WorkflowProblem) {
      return error.code;
    }
    throw error;
  }
}

/** More than the settings before and after a change have room for together. */
const maxKnown = 10_000;

/**
 * What is wrong with each fixed input that was looked at, by the digest of it and of the schema that is to take it. The
 * one that was not used for the longest comes first.
 */
const known = new Map<string, string | undefined>();

/** Each pair is looked at once, since that compiles the schema, which takes long. */
export function inputFault(schema: JsonObject, input: JsonObject): string | undefined {
  const key = createHash("sha256")
    .update(JSON.stringify([schema, input]))
    .digest("base64");
  const fault = known.has(key)
    ? known.get(key)
    : brokenRule(() => fixedInput({ input: schema } as unknown as TaskManifest, { input }, problem));
  known.delete(key);
  known.set(key, fault);
  const [oldest] = known.keys();
  if (known.size > maxKnown && oldest !== undefined) {
    known.delete(oldest);
  }
  return fault;
}

/** Look at the inputs of these workflows one by one, and let whatever else the process has to do come in between. */
export async function rememberInputs(tasks: LiveTasks, workflows: readonly SavedWorkflow[]) {
  for (const { taskId, input } of workflows) {
    const contract = tasks.get(taskId)?.contract;
    if (contract) {
      inputFault(contract.input, input);
      await setImmediate();
    }
  }
}
