import { type CancellationIntent, readCancellations, resolveCancellation } from "../../store/cancellation/store.js";
import type { Queryable } from "../../store/queryable.js";
import type { Sessions } from "../changes/transaction.js";

import { type CancellingLibrary, cancelInTransaction, prepareToCancel } from "./cancel-workflow.js";
import { type CloseGate, unlessAborted } from "./gate.js";
import { cancelledStatus, lockedStatus, unfinishedStatuses } from "./run-row.js";
import { decide, inTransaction } from "./transaction.js";

/** What the one host that executes the runs of the database decides their cancellations with. */
export interface DecidingHost {
  readonly sessions: Sessions;
  readonly library: CancellingLibrary;
  /** Without it nothing is decided, since the run could still act after its cancellation was confirmed. */
  readonly closeGate?: CloseGate;
}

/**
 * Decide what comes of the request to cancel the run and answer its intent, undefined if nobody asked. A run that goes
 * on is cancelled and the intent confirmed, both or neither. One that has ended keeps its end and the intent is lost.
 * The first decision stays. The intent is still pending if this application has no such run.
 *
 * The run's gate is closed first and stays closed whatever comes of this. What the run is still doing is to be aborted
 * only after this has answered: an attempt that failed by the abort could otherwise end the run before it is cancelled.
 *
 * If this fails the intent may be decided or not, and it is to be called again.
 * An error of the gate is the host's own and is thrown as it is.
 */
export async function reconcileCancellation(
  host: DecidingHost,
  runId: string,
  signal: AbortSignal,
): Promise<CancellationIntent | undefined> {
  const { sessions, library, closeGate } = host;
  if (!closeGate) {
    throw new Error("A cancellation is decided only by the host that can keep the run from acting");
  }
  const asked = await inTransaction(sessions, { signal, work: session => intentOf(session, runId) });
  // The gate of a run that nobody asked to cancel stays open.
  if (asked?.resolution !== null) {
    return asked;
  }
  await unlessAborted(signal, closeGate(runId));
  await unlessAborted(signal, prepareToCancel(library));
  return decide(sessions, {
    signal,
    work: async session => {
      const cancel = () => unlessAborted(signal, cancelInTransaction(library, session, runId));
      return decideLocked(session, runId, cancel);
    },
  });
}

const intentOf = async (session: Queryable, runId: string) => (await readCancellations(session, [runId])).get(runId);

async function decideLocked(session: Queryable, runId: string, cancel: () => Promise<void>) {
  const status = await lockedStatus(session, runId);
  // Read only now, since whoever decides holds the run.
  const intent = await intentOf(session, runId);
  if (status === undefined || intent?.resolution !== null) {
    return intent;
  }
  if (!unfinishedStatuses.includes(status)) {
    // Also when it was cancelled, which does not say by whom.
    return resolveCancellation(session, runId, "lost");
  }
  await cancel();
  if ((await lockedStatus(session, runId)) !== cancelledStatus) {
    throw new Error("The library did not cancel the run");
  }
  return resolveCancellation(session, runId, "confirmed");
}
