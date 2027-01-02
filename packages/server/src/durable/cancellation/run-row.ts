import { guarded, validText } from "../../store/failure.js";
import type { Queryable } from "../../store/queryable.js";
import { applicationName } from "../library.js";
import { runWorkflowName } from "../workflow.js";

/**
 * The statuses of a run that has not ended. Of the others, the library would still cancel one that it gave up after too
 * many recoveries, and so give it another end.
 */
export const unfinishedStatuses: readonly string[] = ["ENQUEUED", "DELAYED", "PENDING", "SUSPENDED"];

export const cancelledStatus = "CANCELLED";

/**
 * It waits for whoever is about to write how the run ends, and then sees that. A key of another table to the row can
 * still be added, as by a step of the run.
 */
const lockRun = `SELECT status, application_version AS epoch, owner_xid AS claim, queue_name AS queue
FROM dbos.workflow_status WHERE workflow_uuid = $1 AND application_name = $2 AND name = $3 FOR NO KEY UPDATE`;

/**
 * Lock the run until the transaction ends and answer its status, its epoch, the claim of the execution that owns it and
 * its queue, whatever they are. Undefined if no run of this application has the ID. Whoever writes a run's intent locks
 * the run first, so that no two of them wait for each other.
 */
export async function lockedRun(session: Queryable, runId: string) {
  validText(runId);
  const { rows } = await guarded(session.query(lockRun, [runId, applicationName, runWorkflowName]));
  return (rows as { status: string; epoch: string | null; claim: string | null; queue: string | null }[])[0];
}
