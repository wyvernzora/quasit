import { evaluateRun, type EvaluationHost, type JsonObject, type TaskCatalog, type TestPlan } from "@quasit/core";

import type { Queryable } from "../store/queryable.js";
import type { LogEntry } from "../server/log-sink.js";

import type { Called } from "./admission/called.js";
import { refuseAsked } from "./cancellation/before-attempt.js";
import { refuseRequested } from "./cancellation/requested.js";
import type { Sessions } from "./changes/transaction.js";
import { encodeJson } from "./encode-json.js";
import { failureLine, preparationLine } from "./failure-line.js";
import type { EnvelopeBody, Listing } from "./frames/kinds.js";
import { sealFrame } from "./frames/seal.js";
import { type Conditions, settle, type Stoppable } from "./host/attempt.js";
import { momentNow, refuseOver, runClock, type RunTimes, type TimeSource } from "./host/clock.js";
import { checkInTime } from "./host/ownership.js";
import { LostAnswerError } from "./interruption/lost-answer.js";
import { answeredSteps } from "./interruption/veto.js";
import { ceilingsFor } from "./journal/ceilings.js";
import { openJournal } from "./journal/open.js";
import { awaitRunTime } from "./journal/workflow-time.js";
import type { KeyRing } from "./key-ring.js";
import { refuseLostInStep, stopsRun } from "./library.js";
import { checkPatiently, type Reading, type ReadSchedule, readSchedule, refuseStopped } from "./patient-read.js";
import { privateOperations } from "./private/operations.js";
import { safeFailure } from "./safe-failure.js";
import { sealingKeyId } from "./sealed-record.js";
import type { RunBody, Storing } from "./workflow.js";

/** What a run was asked, as it was admitted. Its limits also size its records, so they are the same at every launch. */
export interface RunAsked extends Pick<EnvelopeBody, "task" | "input" | "limits"> {
  readonly test?: TestPlan;
}

export interface PreparedRun {
  /**
   * What the run was asked. If it has to be read, that is done once and records no step. It is not called for a run
   * that is marked as interrupted.
   */
  readonly envelope: (reading: Reading) => Promise<RunAsked>;
  /** The revision of the root that it was admitted with. */
  readonly revision: string | undefined;
  /**
   * Read all else of the run, or answer nothing for one that is to do nothing, which then ends as succeeded. It must
   * record no step, and is called only once the run's saved steps were read.
   */
  readonly load: (reading: Reading) => Promise<LoadedRun | undefined>;
}

export interface LoadedRun {
  /** The tasks it was admitted with. */
  readonly tasks: TaskCatalog;
  /** For a run whose tasks the engine knows by ID. */
  readonly called?: Called;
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
  /** The database with the library's tables and the server's, in which marks and requests to cancel runs are found. */
  readonly db: Queryable;
  /** Of the same database, for the transaction that marks a run that cannot go on. */
  readonly sessions: Sessions;
  /** Open a run by its ID and its sealed envelope. It must record no step and read nothing else. */
  readonly prepare: (id: string, envelope: string) => Promise<PreparedRun>;
  /** Never throws. */
  readonly log: (entry: LogEntry) => void;
  /** When a read that a run needs before it begins is tried again. Anything but the default is for tests. */
  readonly schedule?: ReadSchedule;
  /** Anything but the system's is for tests. */
  readonly time?: TimeSource;
}

/** A run that is evaluated has saved none. */
const noSteps: ReadonlyMap<number, string> = new Map();

/** A body that evaluates each run against its journal. The run's input is its sealed envelope, its result a sealed close. */
export function evaluatingBody(evaluating: Evaluating): RunBody {
  const { keys, db, sessions, prepare, log, schedule = readSchedule, time } = evaluating;
  return async (id, sealed, closing, { park, cutoff, storing, allStored, fence }) => {
    const { reading, begin } = readingUntil({ schedule, log, closing }, cutoff);
    // Now, so that all that comes before the run's time is known is counted, however the system clock is set meanwhile.
    const enteredAt = momentNow(time);
    let lineOf: typeof failureLine = preparationLine;
    try {
      const runTime = await awaitRunTime(id, reading);
      const { load, ...prepared } = await prepare(id, sealed);
      const keyId = sealingKeyId(sealed);
      lineOf = failureLine;
      const endBySteps = () => answeredSteps({ id, keys, keyId, ...prepared }, { db, sessions, fence }, reading);
      const result = await endBySteps();
      if (result !== undefined) {
        return result;
      }
      lineOf = preparationLine;
      const envelope = await prepared.envelope(reading);
      const carried = await load(reading);
      if (!carried) {
        return await sealedEnd({ id, keys, maxBytes: envelope.limits.maxBytes }, {});
      }
      const loaded = { envelope, ...carried };
      lineOf = failureLine;
      const clock = runClock(runTime, await timeoutsOf(loaded), time, enteredAt);
      await refuseStopped(id, reading);
      const asked = (ended: AbortSignal) => refuseAsked(id, { db, fence }, { ...reading, closing: ended });
      await checkInTime(asked, { clock, signal: closing });
      const conditions = conditionsOf(id, { db, reading }, { closing, cutoff, clock, park, fence });
      const attempt = { ...conditions, id, keys, keyId, steps: noSteps, storing, begin };
      return await evaluateToEnd({ ...loaded, ...clock }, attempt, () => allStored().then(endBySteps));
    } catch (error) {
      // Whatever it is, the close may have made it.
      if (reading.closing.aborted) {
        await park();
      }
      throw toldFailure(error, lineOf(id, error), log);
    }
  };
}

/** What the library is to be given of an error that ended the run, which the log is told of unless the library stops it. */
function toldFailure(error: unknown, line: LogEntry | undefined, log: Evaluating["log"]) {
  if (stopsRun(error)) {
    return error;
  }
  if (line) {
    log(line);
  }
  return safeFailure(error);
}

/** How a run reads, until what leaves it to the next launch. That is the cutoff once the run begins to save its steps. */
function readingUntil(given: Reading, cutoff: AbortSignal) {
  const reading = { ...given };
  const begin = () => {
    reading.closing = cutoff;
  };
  return { reading, begin };
}

/** What the run comes to, or what its saved steps make of it if it was stopped since the answer to a call was lost. */
async function evaluateToEnd(run: Run, attempt: Attempt, endBySteps: () => Promise<string | undefined>) {
  try {
    return await evaluate(run, attempt).finally(() => Promise.allSettled(attempt.late));
  } catch (error) {
    const result = error instanceof LostAnswerError ? await endBySteps() : undefined;
    if (result === undefined) {
      throw error;
    }
    return result;
  }
}

/** What holds for an attempt that is about to begin, and how a step of it says that the library stops it. */
function conditionsOf(
  id: string,
  { db, reading }: Pick<Evaluating, "db"> & { readonly reading: Reading },
  given: Pick<Attempt, "closing" | "cutoff" | "clock" | "park" | "fence">,
) {
  const library = new AbortController();
  const stopping = AbortSignal.any([given.fence.decided, library.signal, given.cutoff]);
  const mayAct = async (ended: AbortSignal) => {
    await refuseRequested(db, id);
    ended.throwIfAborted();
    // Last, since nothing else tells of a takeover.
    await refuseLostInStep(id);
  };
  const actPatiently = (ended: AbortSignal) => checkPatiently(id, () => mayAct(ended), { ...reading, closing: ended });
  return {
    ...given,
    late: new Set<Promise<unknown>>(),
    checkOwner: (signal: AbortSignal) => checkInTime(actPatiently, { clock: given.clock, signal }),
    stopping,
    stopStep: (reason: unknown) => {
      library.abort(reason);
    },
  };
}

interface Run extends LoadedRun, RunTimes {
  readonly envelope: RunAsked;
}

async function timeoutsOf({ envelope, tasks }: Pick<Run, "envelope" | "tasks">) {
  const hostMs = envelope.limits.timeoutMs;
  const root = (await tasks.snapshot()).tasks.get(envelope.task);
  return { hostMs, rootTaskMs: root?.manifest.limits?.timeoutMs ?? hostMs };
}

interface Attempt extends Conditions {
  readonly id: string;
  readonly keys: KeyRing;
  /** The key that sealed the run's envelope. */
  readonly keyId: string;
  readonly steps: ReadonlyMap<number, string>;
  readonly storing: Storing;
  readonly stopStep: (reason: unknown) => void;
  /** Aborts at the cutoff of a close, a moment before its grace is over. */
  readonly cutoff: AbortSignal;
  /** Called once the run is to save its first step, after which the beginning of a close is no matter of it. */
  readonly begin: () => void;
}

async function evaluate(run: Run, attempt: Attempt) {
  const { envelope, tasks, called, discover, hostOf, now, deadlineAt, endsAt } = run;
  const { id, keys, keyId, steps, storing, stopping, stopStep, cutoff, begin, clock } = attempt;
  if (steps.size === 0) {
    // Here and not in the first step, which would keep it. What an earlier attempt has saved is read all the same.
    refuseOver(clock);
  }
  const { limits, ...asked } = envelope;
  // Core records the root's input before it charges it, so that alone can be over the limit.
  const inputBytes = Buffer.byteLength(encodeJson(asked.input, Infinity));
  const maxBytes = Math.max(limits.maxBytes, inputBytes);
  const operations = privateOperations(now);
  const handedOff = new Set<string>();
  const recording = { id, keys, keyId, maxBytes, steps, operations, handedOff, storing, called, cutoff, now };
  const { journal, discovery, revoke } = await openJournal({
    ...recording,
    stop: stopStep,
    // It never settles once a close has begun, so the run then either begins anew at the next launch or goes on.
    discover: () => discover(attempt).finally(begin),
  });
  const output = await settle(
    (signal, stop) =>
      evaluateRun(
        { ...hostOf(discovery.listing, { ...attempt, stop, operations, handedOff }), tasks, limits },
        { ...asked, signal, deadlineAt, clock: { now, endsAt } },
        journal,
      ),
    { stopping, revoke },
  );
  return sealedEnd({ id, keys, maxBytes }, output);
}

/** The result of a run that succeeded. */
function sealedEnd({ id, keys, maxBytes }: Pick<Attempt, "id" | "keys"> & { maxBytes: number }, output: JsonObject) {
  const body = { at: Date.now(), status: "succeeded" as const, output };
  return sealFrame({ kind: "close", path: "0" }, body, { keys, lineage: id, maxBytes: ceilingsFor(maxBytes).frame });
}
