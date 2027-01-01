import { ceilingsFor, maxRunBytes } from "../../journal/ceilings.js";
import type { KeyRing } from "../../key-ring.js";
import { RecordRefusal } from "../../refusal.js";
import { answerWithin, boundedReads, type ReadLimits } from "../bounded-reads.js";
import type { SealedReads } from "../read-pool.js";

import { type AskedRun, readStored, type StoredBounds, type Unfit } from "./stored.js";
import { type RunTrace, traceOf } from "./trace.js";

/** What one answer about a run may take at most, and how many are worked out at once. */
export interface TraceLimits extends ReadLimits, StoredBounds {
  /** The bytes of the texts of all steps together, once they are open. */
  readonly decodedBytes: number;
}

const mebibyte = 1_048_576;

/**
 * By default a run may make 100,000 calls of two or three steps each and have values of 64 MiB, which is more than a
 * person reads and than the server should hold for one. So a run of about a quarter of these bytes is shown whole, and
 * of a larger one the beginning. To open 5,000 steps takes about two seconds, which leaves room before a caller gives
 * up. The encoded bytes have room for the decoded ones in base64, a third longer, and for 1 KiB around each step.
 */
export const traceLimits: TraceLimits = {
  rows: 5_000,
  encodedBytes: 32 * mebibyte,
  decodedBytes: 16 * mebibyte,
  timeoutMs: 10_000,
  maxConcurrent: 2,
};

/** Why there is no trace. Nothing that is stored is in it. */
export type TraceFailure =
  /** The caller may not see the run, of which nothing was read, so this does not say whether there is one. */
  | { readonly failure: "denied" }
  /** Too many reads are under way. */
  | { readonly failure: "busy" }
  /** The check or the read failed or took too long. It says nothing of the run. */
  | { readonly failure: "unavailable" }
  | Unfit
  /** A saved step does not open, for this reason. */
  | { readonly failure: "damaged"; readonly code: RecordRefusal["code"] };

export type TraceAnswer = { readonly trace: RunTrace } | TraceFailure;

/**
 * Whether the caller may see all that the run of this ID has saved. One that fails, or has not settled within the time
 * limit, makes the answer `unavailable`. It takes no place and is not stopped.
 */
export type MayRead = (id: string) => Promise<boolean>;

/**
 * What reads what a run has saved so far, as it was at one moment, for a person to see. It is no ground to go on with
 * the run or to end it. Within its limits it shows the steps from the first on. The check of the caller and the read
 * each have the time limit. A read keeps its place until it has settled, also when its caller has given up, and then
 * opens no further step. Once the signal is aborted nothing further is begun, and the answer is `unavailable`. Its
 * places and those of the other readers on the same sessions should not be more than the sessions, or a read waits for
 * one.
 */
export function runTraceReader(
  { sessions, keys }: { readonly sessions: Pick<SealedReads, "readView">; readonly keys: KeyRing },
  limits: TraceLimits = traceLimits,
) {
  const bounded = boundedReads(limits);
  const read = async (run: AskedRun, signal?: AbortSignal): Promise<TraceAnswer> => {
    signal?.throwIfAborted();
    const late = AbortSignal.timeout(limits.timeoutMs);
    const ending = signal ? AbortSignal.any([signal, late]) : late;
    const stored = await sessions.readView(db => readStored(db, run, limits));
    if ("failure" in stored) {
      return stored;
    }
    // Not the run's own limit, which only its sealed argument has.
    const sealing = { keys, lineage: run.id, maxBytes: ceilingsFor(maxRunBytes).frame };
    return traceOf(stored, sealing, limits.decodedBytes, ending).then(trace => ({ trace }), damaged);
  };
  // Taken from the caller's object once, so that no other run is read than the one that was asked about.
  return async ({ id, epoch }: AskedRun, mayRead: MayRead, signal?: AbortSignal): Promise<TraceAnswer> => {
    const ask = async () => {
      signal?.throwIfAborted();
      return mayRead(id);
    };
    const isAllowed = await answerWithin(ask(), limits.timeoutMs);
    if (isAllowed === false) {
      return { failure: "denied" };
    }
    const answer = isAllowed ? await bounded(() => read({ id, epoch }, signal), { failure: "busy" }) : undefined;
    return answer ?? { failure: "unavailable" };
  };
}

function damaged(error: unknown): TraceFailure {
  if (error instanceof RecordRefusal) {
    return { failure: "damaged", code: error.code };
  }
  throw error;
}
