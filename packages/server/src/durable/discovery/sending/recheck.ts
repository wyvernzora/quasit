import { isDeepStrictEqual } from "node:util";

import { codes, QuasitError, ToolError } from "@quasit/core";

import { clock as databaseClock } from "../../../store/database-clock.js";
import { guarded } from "../../../store/failure.js";
import { type LeaseAcquisition, LeaseLostError, lockLeases, requireLeases } from "../../../store/leases/acquisition.js";
import type { Queryable } from "../../../store/queryable.js";
import type { Edge } from "../../admission/graph.js";
import { type DescribedTool, storedTool } from "../../admission/terms.js";
import { CancellationRequestedError } from "../../cancellation/requested.js";
import type { ChangeHost } from "../../changes/make.js";
import { type ChangeOwner, holdOwner, OwnerLostError } from "../../changes/owner.js";
import { changeOnce } from "../../changes/transaction.js";
import type { StoredTool } from "../../frames/kinds.js";
import { RepeatedAttemptError } from "../../host/model-spend.js";
import { checkPatiently, type Reading } from "../../patient-read.js";
import { unavailable } from "../sources.js";

import { refuseStoppedCall, type StopConditions } from "./stop-check.js";

/** The longest that may pass between the commit of a check and the request that it is for. */
const longestAgeMs = 1_000;

/** The middle of the longest pauses. What waits for a request has less time than a run that waits for its owner. */
const slowMs = 3_000;

/** What a request is checked by, whatever it is for. */
export interface SourceChecking {
  readonly host: ChangeHost;
  /** Who makes the call, as it was when the call began. Whoever has the run by now is never asked for instead. */
  readonly owner: ChangeOwner;
  /** Every lease that the owner won and has not given back, whether the call has to do with it or not. */
  readonly leases: () => readonly LeaseAcquisition[];
  /** The bindings that a source is asked for, of which one has to be granted. A model is asked for none. */
  readonly edges: readonly Edge[] | undefined;
  readonly stops: StopConditions;
  /** When a check that failed for a reason that can pass is made again. */
  readonly reading: Omit<Reading, "closing">;
}

/** What the request of a call is checked by. */
export interface Checking extends Omit<SourceChecking, "edges"> {
  readonly edge: Edge;
  /** What the run was bound with. */
  readonly recorded: StoredTool;
}

/** What a check found. */
export interface Checked {
  /** It goes on to hold for as long as the leases do. */
  readonly areLeasesHeld: () => boolean;
  /** Nothing tells this process of what changes in the database after the check, so it is believed for a short time. */
  readonly isFresh: () => boolean;
}

/** A check that came to no answer, or whose answer is too old, so that nobody knows whether the request may be sent. */
export class FailedCheckError extends Error {
  override name = "FailedCheckError";
}

/** Whether a refusal by a check is no answer to one request alone, and no other of the run may be sent after it. */
export const endsRun = (refusal: unknown) =>
  refusal instanceof FailedCheckError || refusal instanceof OwnerLostError || refusal instanceof RepeatedAttemptError;

/** The same, also when that is so since somebody asked for the run to be cancelled, which is not to end it here. */
export const isOfRun = (refusal: unknown) => endsRun(refusal) || refusal instanceof CancellationRequestedError;

export const leaseLost = () => new QuasitError(codes.lease_lost, "Leases were lost");

/** Refuse a call unless the tool that was found is the recorded one and `checkSource` finds nothing amiss. */
export async function recheckCall(checking: Checking, found: DescribedTool | undefined): Promise<Checked> {
  if (!found || !isDeepStrictEqual(storedTool(found), checking.recorded)) {
    throw unavailable();
  }
  return checkSource({ ...checking, edges: [checking.edge] });
}

/**
 * Refuse a request unless the database says that the owner, a grant of the source if it is for one and all leases of
 * the owner still hold. A check that is too old once it is confirmed is made again, as one that fails. The transaction
 * is over when this settles, so none is open while the request is under way.
 */
export const checkSource = (checking: SourceChecking): Promise<Checked> =>
  askPatiently(checking, async refuse => {
    for (;;) {
      const checked = await checkOnce(checking, refuse);
      if (checked.isFresh()) {
        return checked;
      }
    }
  });

/**
 * What the database answers to a question that a request depends on. One that fails for a reason that can pass is asked
 * again until the call is stopped. Anything else that goes wrong refuses the request too, with a `FailedCheckError`.
 * `ask` gets what refuses a call that was stopped.
 */
export async function askPatiently<Answer>(
  { owner, stops, reading }: Pick<SourceChecking, "owner" | "stops" | "reading">,
  ask: (refuse: () => void) => Promise<Answer>,
): Promise<Answer> {
  let isStopped = false;
  const refuse = () => {
    isStopped = true;
    refuseStoppedCall(stops);
    isStopped = false;
  };
  const schedule = { ...reading.schedule, slowMs: Math.min(reading.schedule.slowMs, slowMs) };
  const patience = { ...reading, schedule, closing: stops.signal };
  return checkPatiently(owner.id, () => ask(refuse), patience).catch((error: unknown) => {
    stops.signal.throwIfAborted();
    throw isStopped || isAnswer(error)
      ? error
      : new FailedCheckError("A request could not be checked", { cause: error });
  });
}

async function checkOnce(checking: SourceChecking, refuseStopped: () => void): Promise<Checked> {
  const { host, stops } = checking;
  let committedWith = 0;
  const refuse = () => {
    refuseStopped();
    // Read before the commit is sent, so that the time until it is confirmed counts.
    committedWith = stops.clock.remainingMs();
  };
  refuse();
  const work = (db: Queryable) => holdAll(db, checking);
  const held = await changeOnce(host.sessions, { signal: stops.signal, refuse, work });
  // The clock counts whole milliseconds, so less than one more than the two readings show has passed.
  return { ...held, isFresh: () => committedWith - stops.clock.remainingMs() < longestAgeMs };
}

/** In the order in which a change locks, since a change of another owner can wait for the same rows. */
async function holdAll(db: Queryable, { host, owner, leases, edges, stops }: SourceChecking) {
  const held = leases();
  await lockLeases(
    db,
    held.map(({ key }) => key),
  );
  if (edges && !(await holdsOne(db, host, edges))) {
    throw unavailable();
  }
  await holdOwner(db, owner, host.holdReservation);
  await requireLeases(db, held).catch(withoutKeys);
  // Read before the question is sent, so that the time it takes is taken off the leases.
  const askedWith = stops.clock.remainingMs();
  const leftMs = await shortestLeft(db, held);
  // The clock counts whole milliseconds, so up to one more than the two readings show has passed.
  return { areLeasesHeld: () => askedWith - stops.clock.remainingMs() + 1 < leftMs };
}

async function holdsOne(db: Queryable, { holdPermission }: ChangeHost, edges: readonly Edge[]) {
  for (const edge of edges) {
    if (await guarded(holdPermission(db, edge))) {
      return true;
    }
  }
  return false;
}

/** For how many more milliseconds of the database's clock all of the leases are held. */
async function shortestLeft(db: Queryable, held: readonly LeaseAcquisition[]) {
  if (held.length === 0) {
    return Infinity;
  }
  const { rows } = await guarded(db.query(`WITH ${databaseClock} SELECT now FROM clock`));
  const [{ now }] = rows as [{ now: number }];
  return Math.min(...held.map(({ expiresAt }) => expiresAt)) - now;
}

function withoutKeys(error: unknown): never {
  throw error instanceof LeaseLostError ? leaseLost() : error;
}

/** Whether the database said that the request may not be sent, of the source, the owner, a lease or the spend. */
const isAnswer = (error: unknown) =>
  error instanceof ToolError ||
  error instanceof OwnerLostError ||
  error instanceof CancellationRequestedError ||
  error instanceof RepeatedAttemptError ||
  (error instanceof QuasitError && (error.code === codes.lease_lost || error.code === codes.limit));
