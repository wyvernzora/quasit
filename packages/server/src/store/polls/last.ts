import { guarded } from "../failure.js";
import type { Queryable } from "../queryable.js";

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
