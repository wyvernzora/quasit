import { codes, type JsonObject, limitsFor, QuasitError, type TaskLimits } from "@quasit/core";

import { encodeJson } from "../encode-json.js";
import { maxRunBytes } from "../journal/ceilings.js";
import { RecordRefusal } from "../refusal.js";

/** Core's defaults with the given ceilings over them, which hold for every launch of the run. */
export function admittedLimits(ceilings: Partial<TaskLimits> | undefined): TaskLimits {
  const limits = limitsFor(ceilings);
  if (limits.maxBytes > maxRunBytes) {
    const most = `A durable run can have at most ${String(maxRunBytes)}`;
    throw new QuasitError(codes.invalid, `The limit maxBytes is ${String(limits.maxBytes)}. ${most}`);
  }
  return limits;
}

/** Refuse an input that no run may have. One that is only over the run's own limit is core's to refuse. */
export function refuseLargeInput(input: JsonObject) {
  try {
    encodeJson(input, maxRunBytes);
  } catch (error) {
    if (error instanceof RecordRefusal) {
      // It says nothing of the input.
      const reason = `The input cannot be recorded in ${String(maxRunBytes)} bytes: ${error.message}`;
      throw new QuasitError(codes.invalid, reason);
    }
    throw error;
  }
}
