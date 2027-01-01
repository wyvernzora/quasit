import { guarded } from "../../store/failure.js";
import type { Queryable } from "../../store/queryable.js";
import { unfinishedStatuses } from "../cancellation/run-row.js";
import { applicationName } from "../library.js";
import { runWorkflowName } from "../workflow.js";

/**
 * How many runs of one epoch can be unfinished before nobody can ask for another. What starts by itself is never
 * refused by them.
 */
export const maxUnfinished = { live: 1000, test: 100 } as const;

/**
 * Written out, as the library's indexes are of some of these alone, and Postgres cannot tell which a parameter has.
 * With them it need not read the runs that have ended, however many there are.
 */
const isUnfinished = unfinishedStatuses.map(status => `status = '${status}'`).join(" OR ");

const countUnfinished = `SELECT count(*)::integer AS found FROM (
  SELECT FROM dbos.workflow_status
  WHERE application_name = $1 AND name = $2 AND queue_name = $3 AND application_version = $4 AND (${isUnfinished})
  LIMIT $5) AS unfinished`;

/** Whether as many runs of the queue are unfinished. */
export async function isFull(
  session: Queryable,
  { queueName, appVersion }: { readonly queueName: string; readonly appVersion: string },
  most: number,
) {
  const values = [applicationName, runWorkflowName, queueName, appVersion, most];
  const { rows } = await guarded(session.query(countUnfinished, values));
  return ((rows as { readonly found: number }[])[0]?.found ?? 0) >= most;
}
