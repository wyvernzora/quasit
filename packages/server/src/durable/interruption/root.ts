import { type CallOutcome, ReplayError } from "@quasit/core";

import { encodeJson } from "../encode-json.js";
import type { EnvelopeBody, FrameBodies } from "../frames/kinds.js";
import { ceilingsFor } from "../journal/ceilings.js";
import { stepNameForm } from "../journal/open.js";
import type { KeyRing } from "../key-ring.js";
import { stepNames } from "../step-name.js";

import { rootPath } from "./tree.js";

/** A run that was taken off the queue, as its envelope has it. */
export interface FoundRun {
  readonly id: string;
  readonly keys: KeyRing;
  /** The key that sealed the envelope. */
  readonly keyId: string;
  readonly envelope: Pick<EnvelopeBody, "task" | "input" | "limits">;
  /** The revision of the root that the run was admitted with. */
  readonly revision: string | undefined;
}

export type RootClose = FrameBodies["close"];

/** As an evaluation has them: core records the root's input before it charges it, so that alone can be over the limit. */
export const ceilingsOf = ({ input, limits }: FoundRun["envelope"]) =>
  ceilingsFor(Math.max(limits.maxBytes, Buffer.byteLength(encodeJson(input, Infinity))));

/**
 * What refuses the saved steps of a root that is not the one the run was admitted with, or did not end as its body says.
 * Their names cover the task, its revision and the exact input, and that of the close the outcome too.
 */
export function rootCheck({ id, keys, keyId, envelope, revision }: FoundRun) {
  const { epoch, protocol } = stepNameForm;
  const { task: target, input } = envelope;
  const nameOf = stepNames({ keys, keyId, lineage: id, maxBytes: ceilingsOf(envelope).subject });
  const root = { target, ...(revision !== undefined && { revision }), input };
  const check = (name: string, kind: "open" | "close", outcome?: CallOutcome) => {
    const subject = { ...root, ...(outcome && { outcome }) };
    if (name !== nameOf({ epoch, protocol, path: rootPath, kind, subject })) {
      throw new ReplayError(`The saved ${kind} of the root is not that of the run as it was admitted`);
    }
  };
  return {
    checkOpen: (name: string) => {
      check(name, "open");
    },
    checkClose: (name: string, close: RootClose) => {
      check(name, "close", outcomeOf(close));
    },
  };
}

/** The outcome as core has it in the name, whose text depends on the order of its members. */
const outcomeOf = (close: RootClose): CallOutcome =>
  close.status === "succeeded"
    ? { status: close.status, output: close.output }
    : { status: close.status, error: close.error, message: close.message };
