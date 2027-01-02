const segment = `workflow_id AS "automationId", execution_kind AS kind, execution_id AS id, phase, generation,
  start_at AS "startAt", end_at AS "endAt"`;

export const openSegment = `INSERT INTO quasit_workflow_occupancy
  (workflow_id, execution_kind, execution_id, phase, generation, start_at)
VALUES ($1, $2, $3, $4, 0, $5)
ON CONFLICT (execution_kind, execution_id, phase, generation) DO NOTHING RETURNING ${segment}`;

/** The segment of a phase, and of a hand-off only if the poll given made it. */
export const readSegment = `SELECT ${segment} FROM quasit_workflow_occupancy
WHERE workflow_id = $1 AND execution_kind = $2 AND execution_id = $3 AND phase = $4
  AND generation = $5 AND ($6::text IS NULL OR handed_off_by = $6)`;

/** One statement, so that no failure leaves the old segment ended without the new one. */
export const moveSegment = `WITH ended AS (
  UPDATE quasit_workflow_occupancy SET end_at = $7
  WHERE workflow_id = $1 AND execution_kind = $2 AND execution_id = $3 AND phase = ANY($4::text[])
    AND generation = $8 AND end_at IS NULL AND start_at <= $7
    AND NOT EXISTS (
      SELECT 1 FROM quasit_workflow_occupancy target
      WHERE target.execution_kind = 'run' AND target.execution_id = $5 AND target.phase = $6 AND target.generation = $9
    )
  RETURNING workflow_id, end_at
)
INSERT INTO quasit_workflow_occupancy
  (workflow_id, execution_kind, execution_id, phase, generation, handed_off_by, start_at)
SELECT workflow_id, 'run', $5, $6, $9, CASE $2 WHEN 'poll' THEN $3 END, end_at
FROM ended RETURNING ${segment}`;

/** Only of a run that had a segment and has no open one, and no earlier than where its last one ended. */
export const reopenSegment = `INSERT INTO quasit_workflow_occupancy
  (workflow_id, execution_kind, execution_id, phase, generation, start_at)
SELECT workflow_id, 'run', execution_id, 'queued', max(generation) + 1, greatest($3, max(end_at))
FROM quasit_workflow_occupancy WHERE workflow_id = $1 AND execution_kind = 'run' AND execution_id = $2
GROUP BY workflow_id, execution_id HAVING count(*) = count(end_at)`;

export const closeSegment = `UPDATE quasit_workflow_occupancy SET end_at = $4
WHERE workflow_id = $1 AND execution_kind = $2 AND execution_id = $3 AND generation = $5
  AND end_at IS NULL AND start_at <= $4`;

/** Whether the execution had the generation and nothing of any generation is open. */
export const isClosed = `SELECT 1 FROM quasit_workflow_occupancy
WHERE workflow_id = $1 AND execution_kind = $2 AND execution_id = $3
HAVING bool_or(generation = $4) AND count(*) = count(end_at)`;

/** By generation and phase, not by instant, since a segment can start and end at one. */
export const latestSegment = `SELECT ${segment} FROM quasit_workflow_occupancy
WHERE workflow_id = $1 AND execution_kind = $2 AND execution_id = $3
ORDER BY generation DESC, array_position(ARRAY['poll', 'queued', 'running', 'draining'], phase) DESC LIMIT 1`;

const covers = (instant: string) => `(start_at <= ${instant} AND end_at > ${instant})`;

/** An open segment blocks now even if the database's clock was set back to before its start. */
const blockerOf = (automation: string, overlap: string, isCovered: string, isAnother = "true") => `SELECT ${segment}
FROM quasit_workflow_occupancy WHERE workflow_id = ${automation} AND (phase <> 'running' OR NOT ${overlap})
  AND (end_at IS NULL OR ${isCovered}) AND ${isAnother}
ORDER BY start_at, execution_kind, execution_id, phase LIMIT 1`;

export const findBlocker = blockerOf(
  "$1",
  "$2::boolean",
  `${covers("$3")} OR ${covers("$4")}`,
  "NOT (execution_kind = 'poll' AND execution_id IS NOT DISTINCT FROM $5::text)",
);

/** What blocks each of many automations now. */
export const findBlockers = `SELECT found.* FROM unnest($1::text[], $2::boolean[]) AS asked (id, overlap)
CROSS JOIN (SELECT extract(epoch FROM clock_timestamp())::float8 * 1000 AS now) AS instant
CROSS JOIN LATERAL (${blockerOf("asked.id", "asked.overlap", covers("instant.now"))}) AS found`;
