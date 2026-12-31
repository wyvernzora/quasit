import { type CancellationIntent, readCancellations, resolveCancellation } from "../../store/cancellation/store.js";
import type { Queryable } from "../../store/queryable.js";
import type { Sessions } from "../changes/transaction.js";

import { type CloseGate, unlessAborted } from "./gate.js";
import { lockedStatus, unfinishedStatuses } from "./run-row.js";
import { decide, inTransaction } from "./transaction.js";

/** What the one host that executes the runs of the database decides their cancellations with. */
export interface DecidingHost {
  readonly sessions: Sessions;
  /** Without it nothing is decided, since the run could still act after its cancellation was confirmed. */
  readonly closeGate?: CloseGate;
}

/**
 * Decide what comes of the request to cancel the run and answer its intent, undefined if nobody asked. The first
 * decision stays, and a run that has ended keeps its end. The run's gate is closed first and stays closed whatever
 * comes of it. The intent is still pending if this application has no such run.
 *
 * If this fails the intent may be decided or not, and it is to be called again.
 */
export async function reconcileCancellation(
  { sessions, closeGate }: DecidingHost,
  runId: string,
  signal: AbortSignal,
): Promise<CancellationIntent | undefined> {
  if (!closeGate) {
    throw new Error("A cancellation is decided only by the host that can keep the run from acting");
  }
  const asked = await inTransaction(sessions, { signal, work: session => intentOf(session, runId) });
  // The gate of a run that nobody asked to cancel stays open.
  if (asked?.resolution !== null) {
    return asked;
  }
  await unlessAborted(signal, closeGate(runId));
  return decide(sessions, { signal, work: session => decideLocked(session, runId) });
}

const intentOf = async (session: Queryable, runId: string) => (await readCancellations(session, [runId])).get(runId);

async function decideLocked(session: Queryable, runId: string) {
  const status = await lockedStatus(session, runId);
  // Read only now, since whoever decides holds the run.
  const intent = await intentOf(session, runId);
  if (status === undefined || intent?.resolution !== null || unfinishedStatuses.includes(status)) {
    return intent;
  }
  // Also when it was cancelled, which does not say by whom.
  return resolveCancellation(session, runId, "lost");
}
