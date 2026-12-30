import { type EvaluatedRun, evaluateRun, type EvaluationHost, type TaskLimits } from "@quasit/core";

import type { LogEntry } from "../triggers/run.js";

import { encodeJson } from "./encode-json.js";
import { failureLine } from "./failure-line.js";
import type { Listing } from "./frames/kinds.js";
import { sealFrame } from "./frames/seal.js";
import { ceilingsFor } from "./journal/ceilings.js";
import { openJournal } from "./journal/open.js";
import { awaitSavedSteps, type ReadSchedule, readSchedule } from "./journal/saved-steps.js";
import type { KeyRing } from "./key-ring.js";
import { stopsRun } from "./library.js";
import { safeFailure } from "./safe-failure.js";
import { sealingKeyId } from "./sealed-record.js";
import { type RunBody, stayPending } from "./workflow.js";

export interface PreparedRun {
  readonly run: Omit<EvaluatedRun, "signal">;
  /**
   * `maxBytes` also bounds the run's records. It must be the same at every launch of a run: a lower one can end a
   * run that would have gone on, as `record_too_large`, `limit` or a replay difference.
   */
  readonly limits: Partial<TaskLimits> & Pick<TaskLimits, "maxBytes">;
  /**
   * Ask the sources of the run's tools. It is called only while no attempt has recorded what they answered, and must not
   * settle once `closing` aborts.
   */
  readonly discover: (closing: AbortSignal) => Promise<readonly Listing[]>;
  /**
   * What the run is evaluated with, from what its sources answered the first attempt. `stop` ends the evaluation with an
   * error that is no outcome of the run, which a tool cannot do by throwing it.
   */
  readonly hostOf: (listing: readonly Listing[], stop: (error: unknown) => void) => Omit<EvaluationHost, "limits">;
}

export interface Evaluating {
  readonly keys: KeyRing;
  /** What the run is evaluated with, from its ID and its sealed envelope. It must record no step. */
  readonly prepare: (id: string, envelope: string) => Promise<PreparedRun>;
  /** Never throws. */
  readonly log: (entry: LogEntry) => void;
  /** When the read of a run's saved steps is tried again. Anything but the default is for tests. */
  readonly schedule?: ReadSchedule;
}

/** A body that evaluates each run against its journal. The run's input is its sealed envelope, its result a sealed close. */
export function evaluatingBody(evaluating: Evaluating): RunBody {
  return async (id, envelope, closing) => {
    try {
      return await evaluate(evaluating, id, envelope, closing);
    } catch (error) {
      if (stopsRun(error)) {
        throw error;
      }
      if (closing.aborted) {
        // Whatever it is, the close may have made it.
        await stayPending();
      }
      const line = failureLine(id, error);
      if (line) {
        evaluating.log(line);
      }
      throw safeFailure(error);
    }
  };
}

async function evaluate(evaluating: Evaluating, id: string, envelope: string, closing: AbortSignal) {
  const { keys, prepare, log, schedule = readSchedule } = evaluating;
  const { run, limits, discover, hostOf } = await prepare(id, envelope);
  // Core records the root's input before it charges it, so that alone can be over the limit.
  const inputBytes = Buffer.byteLength(encodeJson(run.input, Infinity));
  const maxBytes = Math.max(limits.maxBytes, inputBytes);
  const steps = await awaitSavedSteps(id, { schedule, log, closing });
  const recording = { id, keys, keyId: sealingKeyId(envelope), maxBytes, steps, discover: () => discover(closing) };
  const { journal, discovery, revoke } = await openJournal(recording);
  const control = new AbortController();
  const host = hostOf(discovery.listing, error => {
    control.abort(error);
  });
  const signal = AbortSignal.any([closing, control.signal]);
  const { result, settled } = evaluateRun({ ...host, limits }, { ...run, signal }, journal);
  result.catch((error: unknown) => {
    if (stopsRun(error)) {
      // Now, since another attempt may begin while the tools of this one are still stopping.
      revoke();
    }
  });
  // Also when the run failed: its tasks and tools may still be stopping.
  await settled;
  revoke();
  // The run itself only says that it was cancelled.
  control.signal.throwIfAborted();
  const body = { at: Date.now(), status: "succeeded" as const, output: await result };
  return sealFrame({ kind: "close", path: "0" }, body, { keys, lineage: id, maxBytes: ceilingsFor(maxBytes).frame });
}
