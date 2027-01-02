import { guarded } from "../../failure.js";
import type { Queryable } from "../../queryable.js";

/** How often what the automation does and when it fires have changed. Each count comes as text, as Postgres has it. */
export interface Guard {
  readonly action: string;
  readonly timer: string;
  readonly isRetired: boolean;
}

const lockAutomation = `SELECT action_generation AS action, timer_generation AS timer, retired AS "isRetired"
FROM quasit_workflow_guard WHERE workflow_id = $1 FOR UPDATE`;

/**
 * Lock the automation, after the workspace and before any row of its polls, its cursors and its occupancy. All that is
 * written of them is written under this lock, so they need none of their own.
 */
export async function lockGuard(session: Queryable, automationId: string) {
  const { rows } = await guarded(session.query(lockAutomation, [automationId]));
  return (rows as Guard[])[0];
}
