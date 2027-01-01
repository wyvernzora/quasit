import type { RunOrigin } from "@quasit/core";

import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

/** An admitted run that has ended, or that the library does not have any more, which nobody has looked at since. */
export interface UnseenEnd {
  readonly runId: string;
  readonly origin: RunOrigin;
  readonly isTest: boolean;
  readonly rootTaskId: string;
  /** The library's rows of the run are gone. They go first when a run is deleted, and never come back. */
  readonly isGone: boolean;
}

export interface UnseenEnds {
  /** The library's statuses of a run that has ended. */
  readonly ended: readonly string[];
  readonly limit: number;
  /** The last run of the page before. */
  readonly after?: string;
}

// Both tables start at the place, since Postgres can otherwise read all of the library's runs before it. Both IDs have
// the collation of the database: if one had another, a run could seem to be gone.
const readUnseen = `SELECT run_id AS "runId", origin, activation_id IS NULL AS "isTest", root_task_id AS "rootTaskId",
  workflow_uuid IS NULL AS "isGone"
FROM quasit_run_admission LEFT JOIN dbos.workflow_status ON workflow_uuid = run_id AND workflow_uuid > $1
WHERE ended_seen_at IS NULL AND run_id > $1 AND (workflow_uuid IS NULL OR status = ANY($2::text[]))
ORDER BY run_id LIMIT $3`;

/** Of the runs that are not marked as seen, which are about as many as have not ended. */
export async function unseenEnds(db: Queryable, { ended, limit, after = "" }: UnseenEnds): Promise<UnseenEnd[]> {
  return (await guarded(db.query(readUnseen, [after, ended, limit]))).rows as UnseenEnd[];
}

const markRow = `UPDATE quasit_run_admission SET ended_seen_at = floor(extract(epoch FROM clock_timestamp()) * 1000)
WHERE run_id = $1 AND ended_seen_at IS NULL`;

/** Lock the run's admission until the transaction ends and mark it as seen. Answers whether nobody had before. */
export const markEndSeen = async (session: Queryable, runId: string) =>
  (await guarded(session.query(markRow, [runId]))).rowCount === 1;
