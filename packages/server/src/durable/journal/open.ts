import { type Journal, journalProtocol, ReplayError } from "@quasit/core";

import type { FrameBodies, Listing } from "../frames/kinds.js";
import type { StepNameForm } from "../interruption/scan.js";
import type { KeyRing } from "../key-ring.js";
import { OutsideRunError, stopsRun } from "../library.js";
import { decodeStepName, stepNames } from "../step-name.js";

import { ceilingsFor } from "./ceilings.js";
import { recordFrame } from "./record.js";

/** The version of the form in which the server writes a run's steps. */
const stepEpoch = 2;

/** The first step of every run. Core's position `n` is the library's step `n + 1`. */
const discoveryName = `${String(stepEpoch)}:discovery`;

/** How this journal names the steps of a run. */
export const stepNameForm: StepNameForm = {
  discovery: discoveryName,
  epoch: stepEpoch,
  protocol: journalProtocol,
  decode: decodeStepName,
};

export interface RunRecording {
  /** The run that calls. No run is forked, so it is also the lineage of the run's records. */
  readonly id: string;
  readonly keys: KeyRing;
  /** The key that sealed the run's envelope. */
  readonly keyId: string;
  /** The most bytes any value of the run may have, as core counts them. */
  readonly maxBytes: number;
  /** The names of the steps that earlier attempts saved, by their number. It is used up. */
  readonly steps: Map<number, string>;
  /** Ask the sources of the run's tools, unless an earlier attempt did. What it throws is stored as the run's failure. */
  readonly discover: () => Promise<readonly Listing[]>;
}

/**
 * The journal of the run that calls, which must not have recorded a step before, for this attempt at it. What earlier
 * attempts saved is refused with a `ReplayError` unless it begins with the run's discovery.
 */
export async function openJournal({ id, keys, keyId, maxBytes, steps, discover }: RunRecording) {
  if (steps.size > 0 && steps.get(0) !== discoveryName) {
    throw new ReplayError("The saved steps do not begin with the run's discovery");
  }
  steps.delete(0);
  const ceilings = ceilingsFor(maxBytes);
  const nameOf = stepNames({ keys, keyId, lineage: id, maxBytes: ceilings.subject });
  const sealing = { keys, lineage: id, maxBytes: ceilings.frame };
  const discoveredAt = Date.now();
  const discovery = await recordFrame(
    discoveryName,
    { kind: "discovery", path: "0" },
    async () => ({ at: discoveredAt, listing: await discover() }),
    sealing,
  );
  const { guard, revoke } = whileOwned();
  const journal: Journal = {
    saved: new Map(Array.from(steps, ([step, name]) => [step - 1, name])),
    name: step => nameOf({ epoch: stepEpoch, ...step }),
    record: (_position, name, { kind, path }, write) =>
      guard(() => {
        // Now, since the write waits for the call's turn.
        const at = Date.now();
        const timed = async () => ({ ...(await write()), at }) as FrameBodies[typeof kind];
        return recordFrame(name, { kind, path }, timed, sealing);
      }),
  };
  return {
    journal,
    /** What the sources answered the first attempt. */
    discovery,
    /** Refuse every later record: another attempt may own the run now. One under way goes on. */
    revoke,
  };
}

/** Lets an attempt record until it is revoked, or until the library stops it, since another may own the run then. */
function whileOwned() {
  let isRevoked = false;
  const revoke = () => {
    isRevoked = true;
  };
  const guard = async <T>(record: () => Promise<T>) => {
    if (isRevoked) {
      throw new OutsideRunError("The attempt at the run that this journal is of has ended");
    }
    try {
      return await record();
    } catch (error) {
      if (stopsRun(error)) {
        revoke();
      }
      throw error;
    }
  };
  return { guard, revoke };
}
