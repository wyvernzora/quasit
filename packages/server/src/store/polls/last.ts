import { guarded } from "../failure.js";
import type { Queryable } from "../queryable.js";

import { type Attempt, attemptColumns, type PollStatus, statusOf } from "./attempt.js";

/** One timer of a workflow. */
export interface PollTimer {
  readonly workflowId: string;
  readonly generation: bigint;
}

/**
 * One probe for each timer, of the index that is made for it. A cancelled poll may never have asked its source, as when
 * a server stops. One that has yet to begin was stored by a clock that was ahead.
 */
const readLast = `SELECT asked.id AS "workflowId", instant.now - last.reserved_at AS "agoMs"
FROM unnest($1::text[], $2::bigint[]) AS asked (id, timer)
CROSS JOIN (SELECT extract(epoch FROM clock_timestamp())::float8 * 1000 AS now) AS instant CROSS JOIN LATERAL (
  SELECT reserved_at FROM quasit_poll_attempt
  WHERE workflow_id = asked.id AND timer_generation = asked.timer AND disposition IS DISTINCT FROM 'cancelled'
    AND reserved_at <= instant.now
  ORDER BY reserved_at DESC LIMIT 1
) AS last`;

/**
 * How long ago the last poll of each of these timers was reserved that was not cancelled, by the clock of the database.
 * Nothing of a timer that has none.
 */
export async function lastPolls(db: Queryable, timers: readonly PollTimer[]): Promise<ReadonlyMap<string, number>> {
  const ids = timers.map(({ workflowId }) => workflowId);
  const generations = timers.map(({ generation }) => String(generation));
  const { rows } = await guarded(db.query(readLast, [ids, generations]));
  return new Map((rows as { workflowId: string; agoMs: number }[]).map(({ workflowId, agoMs }) => [workflowId, agoMs]));
}

/** One whose end is stored can still go on, as its source does, and then still occupies the workflow. */
const goingOn = `ARRAY(SELECT execution_id FROM quasit_workflow_occupancy
  WHERE workflow_id = ANY($1) AND execution_kind <> 'run' AND end_at IS NULL)`;

/**
 * The last one is read from the index of the polls that timers asked for, along which generations and times go up. What
 * a clock reserved that was ahead is told too. By a join to what goes on, the database, until it has statistics, reads
 * all polls of a workflow and sorts them.
 */
const readBoth = `SELECT last.* FROM unnest($1::text[]) AS asked (id) CROSS JOIN LATERAL (
  SELECT ${attemptColumns}, false AS "goesOn" FROM quasit_poll_attempt
  WHERE workflow_id = asked.id AND timer_generation IS NOT NULL AND disposition IS DISTINCT FROM 'cancelled'
    AND decision_id <> ALL (${goingOn})
  ORDER BY timer_generation DESC, reserved_at DESC LIMIT 1
) AS last
UNION ALL SELECT ${attemptColumns}, true FROM quasit_poll_attempt WHERE decision_id = ANY (${goingOn})`;

export interface WorkflowPolls {
  /** The last one of a timer that is over and was not cancelled. */
  readonly last?: PollStatus;
  /** Whoever asked for it. */
  readonly current?: PollStatus;
}

/** The last poll of each of these workflows, and the one that goes on. Nothing of a workflow that was never polled. */
export async function workflowPolls(
  db: Queryable,
  workflowIds: readonly string[],
): Promise<ReadonlyMap<string, WorkflowPolls>> {
  const { rows } = await guarded(db.query(readBoth, [workflowIds]));
  const polls = new Map<string, WorkflowPolls>();
  for (const { goesOn, ...attempt } of rows as (Attempt & { readonly goesOn: boolean })[]) {
    const { workflowId } = attempt;
    polls.set(workflowId, { ...polls.get(workflowId), [goesOn ? "current" : "last"]: statusOf(attempt) });
  }
  return polls;
}
