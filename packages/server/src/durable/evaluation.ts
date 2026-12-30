import { evaluateRun, type EvaluationHost, type TaskCatalog } from "@quasit/core";

import type { LogEntry } from "../triggers/run.js";

import { encodeJson } from "./encode-json.js";
import { failureLine, preparationLine } from "./failure-line.js";
import type { EnvelopeBody, Listing } from "./frames/kinds.js";
import { sealFrame } from "./frames/seal.js";
import { type Conditions, settle, type Stoppable } from "./host/attempt.js";
import { momentNow, refuseOver, runClock, type TimeSource } from "./host/clock.js";
import { checkInTime } from "./host/ownership.js";
import { ceilingsFor } from "./journal/ceilings.js";
import { openJournal } from "./journal/open.js";
import { awaitSavedSteps } from "./journal/saved-steps.js";
import { awaitRunTime } from "./journal/workflow-time.js";
import type { KeyRing } from "./key-ring.js";
import { refuseCancelled, refuseLost, refuseLostInStep, stopsRun } from "./library.js";
import { type Reading, type ReadSchedule, readSchedule } from "./patient-read.js";
import { safeFailure } from "./safe-failure.js";
import { sealingKeyId } from "./sealed-record.js";
import { type RunBody, stayPending } from "./workflow.js";

export interface PreparedRun {
  /** The run as it was admitted. Its limits also size its records, so they are the same at every launch. */
  readonly envelope: Pick<EnvelopeBody, "task" | "input" | "test" | "limits">;
  /** Read all else of the run. It must record no step, and is called only once the run's saved steps were read. */
  readonly load: (reading: Reading) => Promise<LoadedRun>;
}

export interface LoadedRun {
  /** The tasks it was admitted with. */
  readonly tasks: TaskCatalog;
  /**
   * Ask the sources of the run's tools. It is called only while no attempt has recorded what they answered, and must not
   * settle once `closing` aborts.
   */
  readonly discover: (conditions: Conditions) => Promise<readonly Listing[]>;
  /** What the run is evaluated with, from what its sources answered the first attempt. */
  readonly hostOf: (listing: readonly Listing[], attempt: Stoppable) => Omit<EvaluationHost, "tasks" | "limits">;
}

export interface Evaluating {
  readonly keys: KeyRing;
  /** Open a run by its ID and its sealed envelope. It must record no step and read nothing else. */
  readonly prepare: (id: string, envelope: string) => Promise<PreparedRun>;
  /** Never throws. */
  readonly log: (entry: LogEntry) => void;
  /** When a read that a run needs before it begins is tried again. Anything but the default is for tests. */
  readonly schedule?: ReadSchedule;
  /** Anything but the system's is for tests. */
  readonly time?: TimeSource;
}

/** A body that evaluates each run against its journal. The run's input is its sealed envelope, its result a sealed close. */
export function evaluatingBody({ keys, prepare, log, schedule = readSchedule, time }: Evaluating): RunBody {
  return async (id, sealed, closing) => {
    const reading = { schedule, log, closing };
    // Now, so that all that comes before the run's time is known is counted, however the system clock is set meanwhile.
    const enteredAt = momentNow(time);
    let lineOf: typeof failureLine = preparationLine;
    try {
      const runTime = await awaitRunTime(id, reading);
      const { envelope, load } = await prepare(id, sealed);
      lineOf = failureLine;
      const steps = await awaitSavedSteps(id, reading);
      // The steps are those of another attempt if one took the run over while they were read.
      await refuseStopped(id, closing);
      lineOf = preparationLine;
      const run = { envelope, ...(await load(reading)) };
      lineOf = failureLine;
      const clock = runClock(runTime, await timeoutsOf(run), time, enteredAt);
      await refuseStopped(id, closing);
      const late = new Set<Promise<unknown>>();
      const checkOwner = () => checkInTime(() => refuseLostInStep(id), { clock, closing });
      const attempt = { id, keys, keyId: sealingKeyId(sealed), steps, closing, clock, late, checkOwner };
      return await evaluate(run, attempt).finally(() => Promise.allSettled(late));
    } catch (error) {
      if (stopsRun(error)) {
        throw error;
      }
      // Whatever it is, the close may have made it.
      if (closing.aborted) {
        await stayPending();
      }
      const line = lineOf(id, error);
      if (line) {
        log(line);
      }
      throw safeFailure(error);
    }
  };
}

/**
 * Rejects if the runs close, or if the run was cancelled or taken over. A cancellation clears the claim, so it is asked
 * for first: it would otherwise look like a run that was taken over. The library tries each check again for as long as
 * the database is away, so a close lets none begin.
 */
async function refuseStopped(id: string, closing: AbortSignal) {
  closing.throwIfAborted();
  await refuseCancelled(id);
  closing.throwIfAborted();
  await refuseLost(id);
}

type Run = Pick<PreparedRun, "envelope"> & LoadedRun;

async function timeoutsOf({ envelope, tasks }: Run) {
  const hostMs = envelope.limits.timeoutMs;
  const root = (await tasks.snapshot()).tasks.get(envelope.task);
  return { hostMs, rootTaskMs: root?.manifest.limits?.timeoutMs ?? hostMs };
}

interface Attempt extends Conditions {
  readonly id: string;
  readonly keys: KeyRing;
  /** The key that sealed the run's envelope. */
  readonly keyId: string;
  readonly steps: Map<number, string>;
}

async function evaluate({ envelope, tasks, discover, hostOf }: Run, attempt: Attempt) {
  const { id, keys, keyId, steps, closing, clock } = attempt;
  if (steps.size === 0) {
    // Here and not in the first step, which would keep it. What an earlier attempt has saved is read all the same.
    refuseOver(clock);
  }
  const { limits, ...run } = envelope;
  // Core records the root's input before it charges it, so that alone can be over the limit.
  const inputBytes = Buffer.byteLength(encodeJson(run.input, Infinity));
  const maxBytes = Math.max(limits.maxBytes, inputBytes);
  const recording = { id, keys, keyId, maxBytes, steps };
  const { journal, discovery, revoke } = await openJournal({ ...recording, discover: () => discover(attempt) });
  const output = await settle(
    (signal, stop) =>
      evaluateRun({ ...hostOf(discovery.listing, { ...attempt, stop }), tasks, limits }, { ...run, signal }, journal),
    { closing, revoke, clock },
  );
  const body = { at: Date.now(), status: "succeeded" as const, output };
  return sealFrame({ kind: "close", path: "0" }, body, { keys, lineage: id, maxBytes: ceilingsFor(maxBytes).frame });
}
