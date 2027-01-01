import { guarded } from "../../store/failure.js";
import { postgresOccupancyStore } from "../../store/occupancy/store.js";
import type { Queryable } from "../../store/queryable.js";

import { lockedPlace } from "./place.js";

/** It never changes, so that it can be read before the workflow is locked. */
const readWorkflow = `SELECT workflow_id AS "workflowId" FROM quasit_workflow_occupancy
WHERE execution_kind = 'run' AND execution_id = $1 LIMIT 1`;

/** See `Occupying`. A run that waits in the queue has begun nothing, and leaves its workflow once it is cancelled. */
export async function holdForCancel(session: Queryable, runId: string) {
  const { rows } = await guarded(session.query(readWorkflow, [runId]));
  const [found] = rows as { workflowId: string }[];
  const place = found && (await lockedPlace(session, { runId, workflowId: found.workflowId }));
  if (place?.segment.phase !== "running") {
    return undefined;
  }
  const { workflowId, generation } = place.segment;
  return () => postgresOccupancyStore(session).drain(workflowId, { runId, generation }, place.now);
}
