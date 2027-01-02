import type { HoldReservation } from "../../durable/changes/owner.js";
import { guarded } from "../failure.js";
import type { Queryable } from "../queryable.js";

import { type Attempt, lockAttempt } from "./attempt.js";

/** What a reservation was made under, as it is now. */
interface Current {
  readonly action: string;
  readonly timer: string;
  readonly cursor: string;
  readonly generation: string;
}

/**
 * It takes no lock. A change that is made here has locked its permission already, while an activation locks the
 * automation before the permissions, so the two could wait for each other. The activation comes after a change that
 * holds the permission that it takes away, and a statement of its own sees all that was committed while the first one
 * waited.
 */
const readCurrent = `SELECT automation.action_generation AS action, automation.timer_generation AS timer,
  saved.revision AS cursor, workspace.owner_generation AS generation
FROM quasit_workflow_guard AS automation
JOIN quasit_cursor AS saved ON saved.workflow_id = automation.workflow_id AND saved.source_id = $2
CROSS JOIN quasit_workspace AS workspace
WHERE automation.workflow_id = $1`;

async function currentOf(db: Queryable, { automationId, sourceId }: Attempt) {
  const { rows } = await guarded(db.query(readCurrent, [automationId, sourceId]));
  return (rows as Current[])[0];
}

/** Keep a poll from being decided until the transaction ends, and answer what its owner would have to show now. */
export const holdPoll: HoldReservation = async (db, decisionId) => {
  const attempt = await lockAttempt(db, decisionId);
  const current = attempt && (await currentOf(db, attempt));
  if (!current) {
    return undefined;
  }
  const { id, reservation, binding, disposition, isStopped } = attempt;
  const { timer, ...changed } = current;
  const origin = attempt.timer === null ? ({ origin: "request" } as const) : ({ origin: "timer", timer } as const);
  return {
    isRunning: disposition === null,
    isStopped,
    decision: { id, reservation, binding, ...changed, ...origin },
  };
};
