import { evaluateRun, type EvaluationHost, type TaskCatalog } from "@quasit/core";

import type { LogEntry } from "../triggers/run.js";

import { encodeJson } from "./encode-json.js";
import { failureLine, preparationLine } from "./failure-line.js";
import type { EnvelopeBody, Listing } from "./frames/kinds.js";
import { sealFrame } from "./frames/seal.js";
import { ceilingsFor } from "./journal/ceilings.js";
import { openJournal } from "./journal/open.js";
import { awaitSavedSteps } from "./journal/saved-steps.js";
import type { KeyRing } from "./key-ring.js";
import { stopsRun } from "./library.js";
import { type Reading, type ReadSchedule, readSchedule } from "./patient-read.js";
import { safeFailure } from "./safe-failure.js";
import { sealingKeyId } from "./sealed-record.js";
import { type RunBody, stayPending } from "./workflow.js";

export interface PreparedRun {
  /** The run as it was admitted. Its limits also size its records, so they are the same at every launch. */
  readonly envelope: Pick<EnvelopeBody, "task" | "input" | "test" | "limits">;
  /** The tasks it was admitted with. */
  readonly tasks: TaskCatalog;
  /**
   * Ask the sources of the run's tools. It is called only while no attempt has recorded what they answered, and must not
   * settle once `closing` aborts.
   */
  readonly discover: (closing: AbortSignal) => Promise<readonly Listing[]>;
  /**
   * What the run is evaluated with, from what its sources answered the first attempt. `stop` ends the evaluation with an
   * error that is no outcome of the run, which a tool cannot do by throwing it.
   */
  readonly hostOf: (
    listing: readonly Listing[],
    stop: (error: unknown) => void,
  ) => Omit<EvaluationHost, "tasks" | "limits">;
}

export interface Evaluating {
  readonly keys: KeyRing;
  /** What the run is evaluated with, from its ID and its sealed envelope. It must record no step. */
  readonly prepare: (id: string, envelope: string, reading: Reading) => Promise<PreparedRun>;
  /** Never throws. */
  readonly log: (entry: LogEntry) => void;
  /** When a read that a run needs before it begins is tried again. Anything but the default is for tests. */
  readonly schedule?: ReadSchedule;
}

/** A body that evaluates each run against its journal. The run's input is its sealed envelope, its result a sealed close. */
export function evaluatingBody({ keys, prepare, log, schedule = readSchedule }: Evaluating): RunBody {
  return async (id, envelope, closing) => {
    const reading = { schedule, log, closing };
    let prepared: PreparedRun | undefined;
    try {
      prepared = await prepare(id, envelope, reading);
      const steps = await awaitSavedSteps(id, reading);
      return await evaluate(prepared, { id, keys, keyId: sealingKeyId(envelope), steps, closing });
    } catch (error) {
      if (stopsRun(error)) {
        throw error;
      }
      if (closing.aborted) {
        // Whatever it is, the close may have made it.
        await stayPending();
      }
      const line = prepared ? failureLine(id, error) : preparationLine(id, error);
      if (line) {
        log(line);
      }
      throw safeFailure(error);
    }
  };
}

interface Attempt {
  readonly id: string;
  readonly keys: KeyRing;
  /** The key that sealed the run's envelope. */
  readonly keyId: string;
  readonly steps: Map<number, string>;
  readonly closing: AbortSignal;
}

async function evaluate({ envelope, tasks, discover, hostOf }: PreparedRun, attempt: Attempt) {
  const { id, keys, keyId, steps, closing } = attempt;
  const { limits, ...run } = envelope;
  // Core records the root's input before it charges it, so that alone can be over the limit.
  const inputBytes = Buffer.byteLength(encodeJson(run.input, Infinity));
  const maxBytes = Math.max(limits.maxBytes, inputBytes);
  const recording = { id, keys, keyId, maxBytes, steps, discover: () => discover(closing) };
  const { journal, discovery, revoke } = await openJournal(recording);
  const control = new AbortController();
  const host = hostOf(discovery.listing, error => {
    control.abort(error);
  });
  const signal = AbortSignal.any([closing, control.signal]);
  const { result, settled } = evaluateRun({ ...host, tasks, limits }, { ...run, signal }, journal);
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
