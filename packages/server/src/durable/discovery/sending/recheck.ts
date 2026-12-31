import { isDeepStrictEqual } from "node:util";

import { codes, QuasitError } from "@quasit/core";

import { clock as databaseClock } from "../../../store/database-clock.js";
import { failure, guarded } from "../../../store/failure.js";
import { type LeaseAcquisition, LeaseLostError, lockLeases, requireLeases } from "../../../store/leases/acquisition.js";
import { UnknownCommitError } from "../../../store/lock/decision.js";
import type { Queryable } from "../../../store/queryable.js";
import type { Edge } from "../../admission/graph.js";
import { type DescribedTool, storedTool } from "../../admission/terms.js";
import type { ChangeHost } from "../../changes/make.js";
import { type ChangeOwner, holdOwner } from "../../changes/owner.js";
import { changeOnce } from "../../changes/transaction.js";
import type { StoredTool } from "../../frames/kinds.js";
import { unavailable } from "../sources.js";

import { refuseStoppedCall, type StopConditions } from "./stop-check.js";

export interface Checking {
  readonly host: ChangeHost;
  /** Who makes the call, as it was when the call began. Whoever has the run by now is never asked for instead. */
  readonly owner: ChangeOwner;
  /** Every lease that the owner won and has not given back, whether the call has to do with it or not. */
  readonly leases: () => readonly LeaseAcquisition[];
  readonly edge: Edge;
  /** What the run was bound with. */
  readonly recorded: StoredTool;
  readonly stops: StopConditions;
}

/** What a check found, which goes on to hold for as long as the leases do. */
export interface Checked {
  readonly areLeasesHeld: () => boolean;
}

export const leaseLost = () => new QuasitError(codes.lease_lost, "Leases were lost");

/**
 * Refuse a call unless the tool that was found is the recorded one and the database says that its owner, its grant and
 * all leases of the owner still hold. Anything that goes wrong refuses it too. The transaction is over when this
 * settles, so none is open while the request is under way.
 */
export async function recheckCall(checking: Checking, found: DescribedTool | undefined): Promise<Checked> {
  const { host, stops, recorded } = checking;
  if (!found || !isDeepStrictEqual(storedTool(found), recorded)) {
    throw unavailable();
  }
  const refuse = () => {
    refuseStoppedCall(stops);
  };
  refuse();
  const work = (db: Queryable) => holdAll(db, checking);
  return changeOnce(host.sessions, { signal: stops.signal, refuse, work }).catch(withoutCommit);
}

/** In the order in which a change locks, since a change of another owner can wait for the same rows. */
async function holdAll(db: Queryable, { host, owner, leases, edge, stops }: Checking): Promise<Checked> {
  const held = leases();
  await lockLeases(
    db,
    held.map(({ key }) => key),
  );
  if (!(await host.holdPermission(db, edge))) {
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

/** The transaction changes nothing, so a commit that is not confirmed leaves no doubt but only a check that failed. */
function withoutCommit(error: unknown): never {
  throw error instanceof UnknownCommitError ? failure(error) : error;
}
