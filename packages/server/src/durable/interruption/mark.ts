import { DBOS } from "@dbos-inc/dbos-sdk";
// Internal, since the library has no public way to ask for the claim that this execution was handed.
import { requireOwnerXid } from "@dbos-inc/dbos-sdk/internal/context";

import { guarded, isPassing } from "../../store/failure.js";
import { type FoundInterruption, postgresInterruptionStore } from "../../store/interruptions/store.js";
import { UnknownCommitError } from "../../store/lock/decision.js";
import type { Queryable } from "../../store/queryable.js";
import { CancellationRequestedError } from "../cancellation/requested.js";
import { decide } from "../cancellation/transaction.js";
import type { Sessions } from "../changes/transaction.js";
import { type Ending, endingOf, holdRun } from "../ending/decide.js";
import { maxNameBytes } from "../journal/ceilings.js";
import { OutsideRunError } from "../library.js";
import { pathPattern } from "../path.js";
import { type Reading, readPatiently, refuseStopped } from "../patient-read.js";
import { RecordRefusal, refusalCodes } from "../refusal.js";
import { uncoded } from "../safe-failure.js";

const insertMark = `INSERT INTO quasit_run_interruption (run_id, detected_at, reason, position, path, count)
VALUES ($1, floor(extract(epoch FROM clock_timestamp()) * 1000), $2, $3, $4, $5)`;

const waiting = { msg: "run waiting to be marked as interrupted", code: "interruption_unavailable" };

const pathRule = new RegExp(pathPattern);

/**
 * Mark the run that calls as interrupted. Only the execution that owns the run can, and the first mark stays. Once this
 * resolves the run has its mark. The answer is whether this very try wrote it, which is also false when an earlier one
 * did whose answer was lost. Rejects with a `CancellationRequestedError` and leaves no mark if the run has none yet and
 * a request to cancel it is not decided. For the host of the runs alone, on the database that has the library's tables.
 */
export async function markInterrupted(sessions: Sessions, id: string, found: FoundInterruption, reading: Reading) {
  const claim = ownClaim(id);
  refuseMisplaced(found.path);
  const work = (session: Queryable) => markHeld(session, id, claim, found);
  const save = () => {
    reading.closing.throwIfAborted();
    // Not the signal of the close, which waits for a mark that was begun.
    return decide(sessions, { signal: new AbortController().signal, work });
  };
  const ending = await readPatiently(id, { read: save, isPassing: isPassingSave, waiting }, reading).catch(
    uncoded("The interruption of the run could not be saved"),
  );
  if (ending === "disowned") {
    await refuseStopped(id, reading);
    throw new Error("The run could not be marked as interrupted, though this execution owns it");
  }
  if (ending === "requested") {
    throw new CancellationRequestedError("The run was asked to be cancelled");
  }
  return ending === "mark";
}

/** The lock on the run's row keeps any other execution from taking the run before the mark is committed. */
async function markHeld(session: Queryable, id: string, claim: string, found: FoundInterruption): Promise<Ending> {
  const run = await holdRun(session, id);
  const ending = run ? endingOf(run, { by: "interruption", claim }) : "disowned";
  if (ending === "mark") {
    await guarded(session.query(insertMark, [id, found.reason, found.position, found.path, found.count]));
  }
  return ending;
}

/** A mark that was committed without an answer is found by the next try. */
const isPassingSave = (error: unknown) => error instanceof UnknownCommitError || isPassing(error);

const waitingToRead = { msg: "run waiting to read whether it was interrupted", code: "interruption_unavailable" };

/** The mark that an earlier attempt gave the run, however long the database takes to answer. */
export function readMark(db: Queryable, id: string, reading: Reading) {
  const store = postgresInterruptionStore(db);
  const read = () => {
    reading.closing.throwIfAborted();
    return store.read(id);
  };
  return readPatiently(id, { read, isPassing, waiting: waitingToRead }, reading).catch(
    uncoded("The interruption of the run could not be read"),
  );
}

/** The claim that this execution was handed. The library also gives it to a step, which must not mark its run. */
function ownClaim(id: string) {
  if (!DBOS.isInWorkflow() || DBOS.workflowID !== id) {
    throw new OutsideRunError("Only the run itself can be marked as interrupted, between its steps");
  }
  return requireOwnerXid(id);
}

function refuseMisplaced(path: string) {
  if (path.length > maxNameBytes || !pathRule.test(path)) {
    throw new RecordRefusal(refusalCodes.invalid, "not a call's place");
  }
}
