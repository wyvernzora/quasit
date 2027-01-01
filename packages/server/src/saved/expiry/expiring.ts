import { decide, type Deciding } from "../../durable/cancellation/transaction.js";
import { endedStatuses } from "../../durable/history/inspect/trace.js";
import { type DeletingHost, deleteWorkflows } from "../../durable/maintenance/delete.js";
import type { Releasing } from "../../durable/occupying.js";
import { keepLooking } from "../../server/keep-looking.js";
import { logSink } from "../../server/log-sink.js";
import {
  deleteRuns,
  expiredRuns,
  heldRuns,
  lockAdmissions,
  planDeletion,
  plannedRuns,
} from "../../store/saved/admitted/expired.js";

/** What deletes old runs. None of it is closed here. */
export interface Expiring extends DeletingHost, Releasing {}

const pauseMs = 3_600_000;
const retryMs = 60_000;
/** How long one step may take, which a close waits for. What the library still does after that is not undone. */
const limitMs = 30_000;

interface Pass extends Expiring {
  readonly stopping: AbortSignal;
  /** The runs that this pass has come to and that did not go. */
  readonly left: string[];
}

/** One transaction, which is not begun once the pass is to stop. */
async function inStep<T>({ sessions, stopping }: Pass, work: Deciding<T>["work"]) {
  stopping.throwIfAborted();
  return decide(sessions, {
    signal: AbortSignal.timeout(limitMs),
    work: session => {
      // Again, since it is begun a second time after a commit of which nobody knows.
      stopping.throwIfAborted();
      return work(session);
    },
  });
}

/** Plan the deletion of the next runs that are due. Answers whether there were any. */
async function planNext(pass: Pass) {
  const due = await inStep(pass, session => expiredRuns(session, endedStatuses, pass.left));
  if (due.length === 0) {
    return false;
  }
  const planned = await inStep(pass, async session => {
    await lockAdmissions(session, due);
    const idle = due.filter(runId => !pass.isUnderWay(runId));
    return planDeletion(session, endedStatuses, idle);
  });
  pass.left.push(...due.filter(runId => !planned.includes(runId)));
  return true;
}

/** Delete the next runs that are planned to go. Answers whether all of them went, or nothing if there were none. */
async function deleteNext(pass: Pass) {
  const planned = await inStep(pass, session => plannedRuns(session, pass.left));
  if (planned.length === 0) {
    return undefined;
  }
  // The library would wait for one of these with the whole batch, and keep a session of its own for that.
  const held = await inStep(pass, session => heldRuns(session, planned));
  const free = planned.filter(runId => !held.includes(runId));
  pass.stopping.throwIfAborted();
  const { gone, undecided } = await deleteWorkflows(pass, free, AbortSignal.timeout(limitMs));
  if (undecided.length > 0) {
    throw new Error("The library has other tables than this release knows");
  }
  if (gone.length > 0) {
    await inStep(pass, session => deleteRuns(session, gone));
    pass.log({ level: "info", msg: "old runs deleted", count: gone.length });
  }
  pass.left.push(...planned.filter(runId => !gone.includes(runId)));
  return gone.length === planned.length;
}

/** Delete all runs that are due, first those that were planned to go. Answers whether each that was planned went. */
async function expireAll(pass: Pass) {
  let isWhole = true;
  let hasMore = true;
  while (hasMore) {
    const allWent = await deleteNext(pass);
    isWhole &&= allWent !== false;
    hasMore = allWent !== undefined || (await planNext(pass));
  }
  return isWhole;
}

/**
 * Delete each run of saved tasks that ended long ago and of which nothing is owed, until `close` is called. The library
 * has to be launched, and not only to hold its runs. Every step finds in the database what the one before it has done,
 * so what fails is made again, and the next start goes on where this one ends.
 */
export function keepExpiring(expiring: Expiring) {
  const log = logSink(expiring.log);
  let isTold = false;
  const { look, stop } = keepLooking(async stopping => {
    const isWhole = await expireAll({ ...expiring, log, stopping, left: [] }).catch(() => false);
    if (!isWhole && !isTold && !stopping.aborted) {
      // Without the error, which can hold anything.
      log({ level: "error", msg: "old runs not deleted", code: "expiry_unavailable" });
    }
    isTold = !isWhole;
    return isWhole ? pauseMs : retryMs;
  });
  return {
    look,
    /** Begin nothing more, and wait for the step that is under way. */
    close: stop,
  };
}
