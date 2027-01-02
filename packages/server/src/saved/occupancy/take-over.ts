import { lockedRun, unfinishedStatuses } from "../../durable/cancellation/run-row.js";
import { decide } from "../../durable/cancellation/transaction.js";
import type { Sessions } from "../../durable/changes/transaction.js";
import { guarded } from "../../store/failure.js";
import { postgresOccupancyStore } from "../../store/occupancy/store.js";
import type { Queryable } from "../../store/queryable.js";
import { lockGuard } from "../../store/saved/operations/guard.js";
import { databaseNow } from "../../store/saved/operations/live.js";

import { giveBack, lockedPlace, type Place } from "./place.js";

const limitMs = 10_000;

const readOpen = `SELECT execution_id AS "runId", workflow_id AS "automationId" FROM quasit_workflow_occupancy
WHERE execution_kind = 'run' AND end_at IS NULL`;

/**
 * A run of another epoch is not carried out by this process, so it would keep its automation for as long as nobody
 * cancels it. One that waits already, as an earlier launch that came to nothing has left it, is queued again only once.
 */
async function takeOverIn(session: Queryable, place: Place, epoch: string) {
  const locked = await lockedPlace(session, place);
  if (!locked) {
    return;
  }
  if (locked.isOver || locked.epoch !== epoch) {
    await giveBack(session, locked);
  } else if (locked.segment.phase === "running") {
    const again = { runId: place.runId, generation: locked.segment.generation + 1 };
    await postgresOccupancyStore(session).requeue(place.automationId, again, locked.now);
  }
}

/** Of the unfinished runs of an epoch that occupied an automation and do not now. */
const readGivenUp = `SELECT execution_id AS "runId", workflow_id AS "automationId" FROM quasit_workflow_occupancy
JOIN dbos.workflow_status ON workflow_uuid = execution_id
WHERE execution_kind = 'run' AND application_version = $1 AND status = ANY($2::text[])
GROUP BY execution_id, workflow_id HAVING count(*) = count(end_at)`;

/** A launch of another epoch gave back the automation of this run, which nothing has ended. */
async function queueAgainIn(session: Queryable, { runId, automationId }: Place) {
  await lockGuard(session, automationId);
  const run = await lockedRun(session, runId);
  if (run && unfinishedStatuses.includes(run.status)) {
    await postgresOccupancyStore(session).reopen(automationId, runId, await databaseNow(session));
  }
}

/** See `Occupying`. The runs of other epochs leave first, since one of them can occupy what a run comes back to. */
export async function takeOver(sessions: Sessions, epoch: string) {
  const inTransaction = <T>(work: (session: Queryable) => Promise<T>) =>
    decide(sessions, { signal: AbortSignal.timeout(limitMs), work });
  const { rows } = await inTransaction(session => guarded(session.query(readOpen)));
  for (const place of rows as Place[]) {
    await inTransaction(session => takeOverIn(session, place, epoch));
  }
  const givenUp = await inTransaction(session => guarded(session.query(readGivenUp, [epoch, unfinishedStatuses])));
  for (const place of givenUp.rows as Place[]) {
    await inTransaction(session => queueAgainIn(session, place));
  }
}
