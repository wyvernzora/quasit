import { nowMs } from "../database-clock.js";
import { guarded } from "../failure.js";
import type { Queryable } from "../queryable.js";

/** The clock is read once and ahead: inside of the condition it would have the occupancy asked for poll by poll. */
const deleteOld = `WITH cut AS MATERIALIZED (
  SELECT ${nowMs} - $1::bigint AS at
), old AS MATERIALIZED (
  SELECT decision_id FROM quasit_poll_attempt AS attempt
  WHERE decided_at < (SELECT at FROM cut) AND request_id IS NULL AND NOT EXISTS (
    SELECT FROM quasit_workflow_occupancy WHERE execution_kind = 'poll' AND execution_id = decision_id
    AND (end_at IS NULL OR end_at > (SELECT at FROM cut)))
  ORDER BY decided_at LIMIT $2::bigint FOR UPDATE OF attempt SKIP LOCKED
), occupied AS (
  DELETE FROM quasit_workflow_occupancy
  WHERE execution_kind = 'poll' AND execution_id = ANY(ARRAY(SELECT decision_id FROM old))
)
DELETE FROM quasit_poll_attempt WHERE decision_id = ANY(ARRAY(SELECT decision_id FROM old))`;

/**
 * Delete up to `limit` polls that were decided more than `keptMs` ago, the oldest first, each with what it occupied.
 * Answers how many. One stays that let go of its automation since then, as a slot of a schedule that is decided late
 * asks whether the automation was occupied at its time. So does one that a retry of its command is answered from.
 *
 * `reservePoll` would reserve the ID of one that went as a new one. Nobody asks for that: a timer makes an ID for each
 * time it asks, and a command without its receipt is refused before.
 *
 * `session` is in a transaction of the caller, which passes over the polls that another one has locked.
 */
export async function deleteOldPolls(
  session: Queryable,
  { keptMs, limit }: { readonly keptMs: number; readonly limit: number },
): Promise<number> {
  return (await guarded(session.query(deleteOld, [keptMs, limit]))).rowCount ?? 0;
}
