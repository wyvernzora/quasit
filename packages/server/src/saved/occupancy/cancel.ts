import { guarded } from "../../store/failure.js";
import { postgresOccupancyStore } from "../../store/occupancy/store.js";
import type { Queryable } from "../../store/queryable.js";

import { lockedPlace } from "./place.js";

/** It never changes, so that it can be read before the automation is locked. */
const readAutomation = `SELECT workflow_id AS "automationId" FROM quasit_workflow_occupancy
WHERE execution_kind = 'run' AND execution_id = $1 LIMIT 1`;

/** See `Occupying`. A run that waits in the queue has begun nothing, and leaves its automation once it is cancelled. */
export async function holdForCancel(session: Queryable, runId: string) {
  const { rows } = await guarded(session.query(readAutomation, [runId]));
  const [found] = rows as { automationId: string }[];
  const place = found && (await lockedPlace(session, { runId, automationId: found.automationId }));
  if (place?.segment.phase !== "running") {
    return undefined;
  }
  const { automationId, generation } = place.segment;
  return () => postgresOccupancyStore(session).drain(automationId, { runId, generation }, place.now);
}
