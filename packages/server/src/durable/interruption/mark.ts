import { DBOS } from "@dbos-inc/dbos-sdk";
// Internal, since the library has no public way to ask for the claim that this execution was handed.
import { requireOwnerXid } from "@dbos-inc/dbos-sdk/internal/context";

import { QuasitError } from "@quasit/core";

import { guarded, isPassing } from "../../store/failure.js";
import { type FoundInterruption, postgresInterruptionStore } from "../../store/interruptions/store.js";
import type { Queryable } from "../../store/queryable.js";
import { CancellationRequestedError } from "../cancellation/requested.js";
import { maxNameBytes } from "../journal/ceilings.js";
import { OutsideRunError } from "../library.js";
import { pathPattern } from "../path.js";
import { type Reading, readPatiently, refuseStopped } from "../patient-read.js";
import { RecordRefusal, refusalCodes } from "../refusal.js";

/**
 * One statement, so that no other execution can take the run between the check and the write: the lock on the run's row
 * holds until both are committed. It is the lock that the library takes for a step's result.
 *
 * A request to cancel the run that is not decided keeps it from a first mark. Whoever asks locks the same row, but the
 * statement sees what was committed when it began. So a request that is committed while it waits for that lock is not
 * seen and the run is marked. The request is then lost to the end of the run, or cancels it before that is stored.
 */
const markOwned = `WITH owned AS (
  SELECT workflow_uuid FROM dbos.workflow_status WHERE workflow_uuid = $1 AND owner_xid = $2 FOR NO KEY UPDATE
), asked AS (
  SELECT FROM quasit_run_cancellation WHERE run_id = $1 AND resolution IS NULL
    AND NOT EXISTS (SELECT FROM quasit_run_interruption WHERE run_id = $1)
), inserted AS (
  INSERT INTO quasit_run_interruption (run_id, detected_at, reason, position, path, count)
  SELECT workflow_uuid, floor(extract(epoch FROM clock_timestamp()) * 1000), $3::text, $4::integer, $5::text, $6::integer
  FROM owned WHERE NOT EXISTS (SELECT FROM asked)
  ON CONFLICT (run_id) DO NOTHING
  RETURNING run_id
)
SELECT EXISTS (SELECT FROM owned) AS owned, EXISTS (SELECT FROM asked) AS asked, EXISTS (SELECT FROM inserted) AS inserted`;

const waiting = { msg: "run waiting to be marked as interrupted", code: "interruption_unavailable" };

const pathRule = new RegExp(pathPattern);

/**
 * Mark the run that calls as interrupted. Only the execution that owns the run can, and the first mark stays. Once this
 * resolves the run has its mark. The answer is whether this very statement wrote it, which is also false when an earlier
 * one did whose answer was lost. Rejects with a `CancellationRequestedError` and leaves no mark if the run has none yet
 * and a request to cancel it is not decided. For the host of the runs alone, on the database that has the library's tables.
 */
export async function markInterrupted(db: Queryable, id: string, found: FoundInterruption, reading: Reading) {
  const claim = ownClaim(id);
  refuseMisplaced(found.path);
  const values = [id, claim, found.reason, found.position, found.path, found.count];
  const save = async () => {
    reading.closing.throwIfAborted();
    const { rows } = await guarded(db.query(markOwned, values));
    return rows[0] as { owned: boolean; asked: boolean; inserted: boolean };
  };
  const { owned, asked, inserted } = await readPatiently(id, { read: save, isPassing, waiting }, reading).catch(
    uncoded("saved"),
  );
  if (!owned) {
    await refuseStopped(id, reading);
    throw new Error("The run could not be marked as interrupted, though this execution owns it");
  }
  if (asked) {
    throw new CancellationRequestedError("The run was asked to be cancelled");
  }
  return inserted;
}

const waitingToRead = { msg: "run waiting to read whether it was interrupted", code: "interruption_unavailable" };

/** The mark that an earlier attempt gave the run, however long the database takes to answer. */
export function readMark(db: Queryable, id: string, reading: Reading) {
  const store = postgresInterruptionStore(db);
  const read = () => {
    reading.closing.throwIfAborted();
    return store.read(id);
  };
  return readPatiently(id, { read, isPassing, waiting: waitingToRead }, reading).catch(uncoded("read"));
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

/** The code of a store's failure would end the run as if its task had failed. */
const uncoded = (what: string) => (error: unknown) => {
  throw error instanceof QuasitError
    ? new Error(`The interruption of the run could not be ${what}`, { cause: error })
    : error;
};
