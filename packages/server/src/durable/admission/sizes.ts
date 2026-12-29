import { codes, type JsonObject, limitsFor, QuasitError, type TaskLimits } from "@quasit/core";

import { encodeJson } from "../encode-json.js";
import { envelopeText, maxEnvelopeBytes } from "../frames/envelope.js";
import type { EnvelopeBody } from "../frames/kinds.js";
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
  recordable("The input", maxRunBytes, () => encodeJson(input, maxRunBytes));
}

/** Refuse what could not be sealed as an envelope. */
export function refuseUnsealable(envelope: EnvelopeBody) {
  recordable("The run with its test plan and tasks", maxEnvelopeBytes, () => envelopeText(envelope));
}

function recordable(what: string, maxBytes: number, encode: () => string) {
  try {
    encode();
  } catch (error) {
    if (error instanceof RecordRefusal) {
      // It says nothing of the content.
      const reason = `${what} cannot be recorded in ${String(maxBytes)} bytes: ${error.message}`;
      throw new QuasitError(codes.invalid, reason);
    }
    throw error;
  }
}
