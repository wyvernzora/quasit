import { codes, limitsFor, QuasitError, type TaskLimits } from "@quasit/core";

import { maxRunBytes } from "../journal/ceilings.js";

/** Core's defaults with the given ceilings over them, which hold for every launch of the run. */
export function admittedLimits(ceilings: Partial<TaskLimits> | undefined): TaskLimits {
  const limits = limitsFor(ceilings);
  if (limits.maxBytes > maxRunBytes) {
    const most = `A durable run can have at most ${String(maxRunBytes)}`;
    throw new QuasitError(codes.invalid, `The limit maxBytes is ${String(limits.maxBytes)}. ${most}`);
  }
  return limits;
}
