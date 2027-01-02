import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

const dayMs = 86_400_000;

/**
 * How long a run is kept once it has ended. The statistics compare the last 30 days with the 30 before, and a run never
 * ends before it was created, so none that they count is missing. The day more is for the time that they count back
 * from, which is by another clock and passes while they count.
 */
export const keptMs = 61 * dayMs;

/** The library deletes no more at once. */
const batchSize = 100;

const now = "(extract(epoch FROM now()) * 1000)::bigint";

/** What the library has of a run that ended so long ago. In the type of the column, or its index would not serve it. */
const isOld = `status = ANY($2::text[])
  AND completed_at < ${now} - ${String(keptMs)}`;

/**
 * None of this can begin again once a run has ended and was looked at. What it occupied stays for a day, since a slot of
 * a schedule that is decided late asks whether the automation was occupied at its time.
 */
const owesNothing = `ended_seen_at IS NOT NULL
  AND NOT EXISTS (SELECT FROM quasit_run_cancellation AS request
    WHERE request.run_id = admission.run_id AND resolution IS NULL)
  AND NOT EXISTS (SELECT FROM quasit_workflow_occupancy
    WHERE execution_kind = 'run' AND execution_id = admission.run_id
      AND (end_at IS NULL OR end_at > ${now} - ${String(dayMs)}))
  AND NOT EXISTS (SELECT FROM quasit_failure_event AS event
    WHERE kind = 'run' AND subject = admission.run_id AND NOT EXISTS (SELECT FROM quasit_notice AS notice
      WHERE (notice.kind, notice.subject, notice.episode) = (event.kind, event.subject, event.episode)))`;

const readExpired = `SELECT run_id AS "runId" FROM dbos.workflow_status
JOIN quasit_run_admission AS admission ON run_id = workflow_uuid
WHERE ${isOld} AND deletion_planned_at IS NULL AND ${owesNothing} AND run_id <> ALL($1::text[])
ORDER BY completed_at, run_id LIMIT ${String(batchSize)}`;

const lockRows = "SELECT FROM quasit_run_admission WHERE run_id = ANY($1::text[]) ORDER BY run_id FOR UPDATE";

const planRows = `UPDATE quasit_run_admission AS admission
SET deletion_planned_at = coalesce(deletion_planned_at, floor(extract(epoch FROM clock_timestamp()) * 1000))
FROM dbos.workflow_status
WHERE workflow_uuid = run_id AND run_id = ANY($1::text[]) AND ${isOld} AND ${owesNothing}
RETURNING run_id AS "runId"`;

const readPlanned = `SELECT run_id AS "runId" FROM quasit_run_admission
WHERE deletion_planned_at IS NOT NULL AND run_id <> ALL($1::text[]) ORDER BY run_id LIMIT ${String(batchSize)}`;

/** A delete waits for a lock of any strength, and only the strongest one passes over all of them. */
const readHeld = `WITH free AS MATERIALIZED (
  SELECT workflow_uuid FROM dbos.workflow_status WHERE workflow_uuid = ANY($1::text[]) FOR UPDATE SKIP LOCKED
)
SELECT workflow_uuid AS "runId" FROM dbos.workflow_status
WHERE workflow_uuid = ANY($1::text[]) AND workflow_uuid NOT IN (SELECT workflow_uuid FROM free)`;

/**
 * The decision of a failure goes with the failure, and what a schedule was told of a run with its admission. What can
 * stay and name the run is the spend, a receipt with its poll and the failure of another run that the run told of. Other
 * polls and failures mostly went before it, or go soon after.
 */
const deleteRows = [
  "DELETE FROM quasit_run_cancellation WHERE run_id = ANY($1::text[])",
  "DELETE FROM quasit_run_interruption WHERE run_id = ANY($1::text[])",
  "DELETE FROM quasit_run_wait WHERE run_id = ANY($1::text[])",
  "DELETE FROM quasit_workflow_occupancy WHERE execution_kind = 'run' AND execution_id = ANY($1::text[])",
  "DELETE FROM quasit_failure_event WHERE kind = 'run' AND subject = ANY($1::text[])",
  "DELETE FROM quasit_run_admission WHERE run_id = ANY($1::text[])",
];

async function idsOf(db: Queryable, statement: string, values: unknown[]) {
  const { rows } = await guarded(db.query(statement, values));
  return (rows as { runId: string }[]).map(({ runId }) => runId);
}

/** The next runs but for these that are old enough and owe nothing, in the order in which they ended. */
export const expiredRuns = (db: Queryable, ended: readonly string[], except: readonly string[]) =>
  idsOf(db, readExpired, [except, ended]);

/** Lock the admissions of these runs until the transaction ends. */
export const lockAdmissions = (session: Queryable, runIds: readonly string[]) =>
  guarded(session.query(lockRows, [runIds]));

/**
 * Plan the deletion of those of the runs of which the same still is so, and answer them. It is a statement after that of
 * the lock: one that waits for a lock itself sees the row as it is by then, and all others as they were.
 */
export const planDeletion = (session: Queryable, ended: readonly string[], runIds: readonly string[]) =>
  idsOf(session, planRows, [runIds, ended]);

/** The next runs but for these whose deletion is planned. */
export const plannedRuns = (db: Queryable, except: readonly string[]) => idsOf(db, readPlanned, [except]);

/** Those of the runs whose row in the library another session holds, so that deleting them would wait. */
export const heldRuns = (session: Queryable, runIds: readonly string[]) => idsOf(session, readHeld, [runIds]);

/** Delete what this server has of runs of which the library has nothing any more. */
export async function deleteRuns(session: Queryable, runIds: readonly string[]) {
  await lockAdmissions(session, runIds);
  for (const statement of deleteRows) {
    await guarded(session.query(statement, [runIds]));
  }
}
