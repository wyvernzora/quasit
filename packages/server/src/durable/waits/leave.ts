import type { PoolClient } from "pg";

import { isPassing } from "../../store/failure.js";
import { UnknownCommitError } from "../../store/lock/decision.js";
import { type NewWait, readWait, type RunWait, writeWait } from "../../store/waits/store.js";
import { CancellationRequestedError } from "../cancellation/requested.js";
import { decide } from "../cancellation/transaction.js";
import { runOwner } from "../changes/owner.js";
import { holdRun, leavingOf } from "../ending/decide.js";
import { refuseCancelled, refuseLostInStep, waitingQueue } from "../library.js";
import { checkPatiently, type Reading, readPatiently } from "../patient-read.js";
import { uncoded } from "../safe-failure.js";

import { hasEnded, type MovingHost, moveRun } from "./move.js";

const waiting = { msg: "run waiting to leave for its wait", code: "wait_unavailable" };

/** Whether the run has left. It stays if its wait had ended already, as the row that comes with that says. */
export type Left = { readonly state: "left" } | { readonly state: "ended"; readonly wait: RunWait };

/**
 * Write the wait and put the run that calls where nothing takes it off, both or neither. For the step of the run that
 * stores what comes of the wait, and only for the execution that owns the run. Once the run has left, also if it was
 * woken since, the step has to end by `refuseLostInStep`, for which the library stores nothing.
 *
 * The ID of a wait names its question, so a row can be there from before somebody took the steps of the run away. The
 * run leaves for it, with the times that it has, or goes by what became of it.
 *
 * It is tried until the database answers or `reading.closing` aborts, which also ends a try. Rejects with a
 * `CancellationRequestedError` if a request to cancel the run is not decided. The step has to hold that one back by
 * `unlessRequested`, or the library stores it as the failure of the step. Rejects as the library does if the run was
 * cancelled or taken over. After any other failure but an abort nothing was written, unless an earlier try was not
 * answered.
 */
export async function leaveForWait({ sessions, library }: MovingHost, wait: NewWait, reading: Reading): Promise<Left> {
  const { runId } = wait;
  const { claim } = runOwner(runId);
  const work = (session: PoolClient) => leaveHeld(session, library, wait, claim);
  const read = () => decide(sessions, { signal: reading.closing, work });
  const tried = await readPatiently(runId, { read, isPassing: isPassingMove, waiting }, reading, lookAtNothing).catch(
    uncoded("The run could not leave for its wait"),
  );
  if (tried.state === "disowned") {
    await checkPatiently(runId, () => refuseStoppedInStep(runId), reading);
    throw new Error("The run could not leave for its wait, though this execution owns it");
  }
  if (tried.state === "requested") {
    throw new CancellationRequestedError("The run was asked to be cancelled");
  }
  return tried;
}

type Tried = Left | { readonly state: "disowned" } | { readonly state: "requested" };

async function leaveHeld(
  session: PoolClient,
  library: MovingHost["library"],
  wait: NewWait,
  claim: string,
): Promise<Tried> {
  const run = await holdRun(session, wait.runId);
  const leaving = run ? leavingOf(run, claim) : "disowned";
  if (leaving === "requested") {
    return { state: leaving };
  }
  const found = await readWait(session, wait.id);
  if (leaving === "disowned") {
    // An earlier try had the run leave, by which it lost its claim, and was not answered.
    return { state: found ? "left" : leaving };
  }
  if (found) {
    refuseOtherCall(found, wait);
    if (hasEnded(found)) {
      return { state: "ended", wait: found };
    }
  } else {
    await writeWait(session, wait);
  }
  await moveRun(library, session, wait.runId, waitingQueue);
  return { state: "left" };
}

function refuseOtherCall(found: RunWait, { runId, path, position }: NewWait) {
  if (found.runId !== runId || found.path !== path || found.position !== position) {
    throw new Error("The wait is of another call");
  }
}

/** A try that left without an answer is found by the next one. */
const isPassingMove = (error: unknown) => error instanceof UnknownCommitError || isPassing(error);

/**
 * Between two tries. Each begins with a look at the run that tells all, and a check of the owner here would take a run
 * that has left, without an answer, for one that was taken over.
 */
const lookAtNothing = () => Promise.resolve();

/** A cancellation clears the claim, so it is asked for first: it would otherwise look like a run that was taken over. */
async function refuseStoppedInStep(id: string) {
  await refuseCancelled(id);
  await refuseLostInStep(id);
}
