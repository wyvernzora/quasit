import { isDeepStrictEqual } from "node:util";

import { DBOS } from "@dbos-inc/dbos-sdk";
// Internal, since the library has no public way to ask for the claim that this execution was handed.
import { requireOwnerXid } from "@dbos-inc/dbos-sdk/internal/context";

import { guarded } from "../../store/failure.js";
import type { Queryable } from "../../store/queryable.js";
import { refuseRequested } from "../cancellation/requested.js";
import { OutsideRunError } from "../library.js";

/** An execution of a run, by the claim that it was handed when it took the run. */
export interface RunOwner {
  readonly kind: "run";
  readonly id: string;
  readonly claim: string;
}

/** What a poll was decided to do and which process won it, all of which its reservation still has to say. */
interface PollDecision {
  readonly id: string;
  /** Of the process that won the decision. */
  readonly generation: string;
  readonly reservation: string;
  readonly action: string;
  readonly binding: string;
  readonly cursor: string | null;
}

/** What asked for a poll. Only one that a timer began has a timer. */
type PollOrigin = { readonly origin: "timer"; readonly timer: string } | { readonly origin: "request" };

/** A poll of a trigger. */
export type PollOwner = { readonly kind: "poll" } & PollDecision & PollOrigin;

/** Who makes a change. It comes from the host alone, never from a task. */
export type ChangeOwner = RunOwner | PollOwner;

/** What the reservation of a poll says now. */
export interface Reservation {
  readonly isRunning: boolean;
  readonly isStopped: boolean;
  readonly decision: PollDecision & PollOrigin;
}

/** Lock the reservation of the decision of this ID until the transaction ends, and answer it if there is one. */
export type HoldReservation = (db: Queryable, id: string) => Promise<Reservation | undefined>;

/** Whoever makes the change is not, or no longer, the one that may. */
export class OwnerLostError extends Error {
  override name = "OwnerLostError";
}

/** The present step's own execution of its run, never whichever the database says has the run now. */
export function runOwner(id: string): RunOwner {
  if (!DBOS.isInStep() || DBOS.workflowID !== id) {
    throw new OutsideRunError("Only a step of the run can change anything for it");
  }
  return { kind: "run", id, claim: requireOwnerXid(id) };
}

/** As `runOwner`, for the run itself between its steps, of which it may have none yet. */
export function ownerBetweenSteps(id: string): RunOwner {
  if (!DBOS.isInWorkflow() || DBOS.workflowID !== id) {
    throw new OutsideRunError("Only the run itself can be asked for its claim, between its steps");
  }
  return { kind: "run", id, claim: requireOwnerXid(id) };
}

/**
 * The lock that the library takes for a step's result. A cancellation or a takeover waits for it, so either it comes
 * first and this finds no row, or the change is committed before it.
 */
const lockOwnedRun = `SELECT FROM dbos.workflow_status
WHERE workflow_uuid = $1 AND owner_xid = $2 AND status = 'PENDING' FOR NO KEY UPDATE`;

/**
 * Fail unless the owner still is the one, and keep it so until the transaction ends. Without `holdReservation` no poll
 * is one. A run that somebody asked to cancel is refused too. Whoever asks locks the run first, so either this sees the
 * request or that waits for the transaction. A poll is stopped by its reservation alone, whatever run has its ID.
 */
export async function holdOwner(db: Queryable, owner: ChangeOwner, holdReservation?: HoldReservation) {
  const isHeld = owner.kind === "run" ? await holdsRun(db, owner) : await holdsPoll(db, owner, holdReservation);
  if (!isHeld) {
    throw new OwnerLostError(`The ${owner.kind} has another owner or none`);
  }
  if (owner.kind === "run") {
    await refuseRequested(db, owner.id);
  }
}

async function holdsRun(db: Queryable, { id, claim }: RunOwner) {
  const { rowCount } = await guarded(db.query(lockOwnedRun, [id, claim]));
  return rowCount === 1;
}

async function holdsPoll(db: Queryable, owner: PollOwner, holdReservation?: HoldReservation) {
  const reserved = await holdReservation?.(db, owner.id);
  const decided = { kind: owner.kind, ...reserved?.decision };
  return reserved?.isRunning === true && !reserved.isStopped && isDeepStrictEqual(decided, owner);
}
