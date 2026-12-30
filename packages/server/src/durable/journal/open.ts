import { type Journal, journalProtocol, ReplayError, type SavedStep } from "@quasit/core";

import type { FrameBodies, FrameKind, Listing } from "../frames/kinds.js";
import type { FrameHead, FrameSealing } from "../frames/seal.js";
import type { StepNameForm } from "../interruption/scan.js";
import type { KeyRing } from "../key-ring.js";
import { OutsideRunError, stopsRun } from "../library.js";
import { decodeStepName, savedStepOf, stepNames } from "../step-name.js";
import type { Storing } from "../workflow.js";

import { ceilingsFor } from "./ceilings.js";
import { recordFrame } from "./record.js";

/** The version of the form in which the server writes a run's steps. */
const stepEpoch = 3;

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
  /** The names of the steps that earlier attempts saved, by their number. */
  readonly steps: ReadonlyMap<number, string>;
  /** Ask the sources of the run's tools, unless an earlier attempt did. What it throws is stored as the run's failure. */
  readonly discover: () => Promise<readonly Listing[]>;
  readonly storing: Storing;
  /** Whole milliseconds since the epoch, by which each step is timed. */
  readonly now: () => number;
}

/**
 * The journal of the run that calls, which must not have recorded a step before, for this attempt at it. What earlier
 * attempts saved is refused with a `ReplayError` unless it begins with the run's discovery.
 */
export async function openJournal({ id, keys, keyId, maxBytes, steps, discover, storing, now }: RunRecording) {
  if (steps.size > 0 && steps.get(0) !== discoveryName) {
    throw new ReplayError("The saved steps do not begin with the run's discovery");
  }
  const ceilings = ceilingsFor(maxBytes);
  const nameOf = stepNames({ keys, keyId, lineage: id, maxBytes: ceilings.subject });
  const sealing = { keys, lineage: id, maxBytes: ceilings.frame };
  const discoveredAt = now();
  const recordNew = refusingRepeats(steps, sealing, storing);
  const discovery = await recordNew(0, discoveryName, { kind: "discovery", path: "0" }, async () => ({
    at: discoveredAt,
    listing: await discover(),
  }));
  const { guard, revoke } = whileOwned();
  const journal: Journal = {
    saved: savedByCore(steps),
    name: step => nameOf({ epoch: stepEpoch, ...step }),
    record: (position, name, { kind, path }, write) =>
      guard(() => {
        // Now, since the write waits for the call's turn.
        const at = now();
        const timed = async () => ({ ...(await write(at)), at }) as FrameBodies[typeof kind];
        return recordNew(position + 1, name, { kind, path }, timed);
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

/** The saved steps but the discovery, by core's positions. */
function savedByCore(steps: ReadonlyMap<number, string>) {
  const saved = new Map<number, SavedStep>();
  for (const [step, name] of steps) {
    const one = savedStepOf(name);
    if (one) {
      saved.set(step - 1, one);
    } else if (step !== 0) {
      throw new ReplayError(`The saved step ${String(step)} is not one of this server's`);
    }
  }
  return saved;
}

/**
 * Lets a step be written only if no earlier attempt saved it or, for a result, the open right before it, whose call may
 * have been made then. The library asks for neither as long as it answers with what was read before. It would store
 * whatever a step throws, so a refused step never ends, and the refusal comes out beside it.
 */
function refusingRepeats(saved: ReadonlyMap<number, string>, sealing: FrameSealing, storing: Storing) {
  const steps = new Set(saved.keys());
  return <K extends FrameKind>(
    step: number,
    name: string,
    head: FrameHead<K>,
    write: () => Promise<FrameBodies[K]>,
  ) => {
    const { promise: refused, reject } = Promise.withResolvers<never>();
    const writeNew = () => {
      if (!steps.has(step) && !(head.kind === "result" && steps.has(step - 1))) {
        return write();
      }
      reject(new ReplayError(`An earlier attempt had reached the step ${String(step)}: ${head.kind} of ${head.path}`));
      return new Promise<never>(() => undefined);
    };
    const recorded = recordFrame(name, head, () => writeNew().finally(countStoring), sealing);
    // Not before there is a body, since a step that is stopped before that never ends.
    const countStoring = () => {
      const end = storing.begin();
      recorded.then(end, end);
    };
    return Promise.race([recorded, refused]);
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
