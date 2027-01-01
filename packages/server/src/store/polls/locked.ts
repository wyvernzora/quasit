import { guarded } from "../failure.js";
import type { Queryable } from "../queryable.js";
import { lockHeads, type WorkspaceHeads } from "../saved/draft/heads.js";

import { type Attempt, lockAttempt, readAttempt } from "./attempt.js";

/** How often what the workflow does and when it fires have changed. Each count comes as text, as Postgres has it. */
export interface Guard {
  readonly action: string;
  readonly timer: string;
  readonly isRetired: boolean;
}

const lockWorkflow = `SELECT action_generation AS action, timer_generation AS timer, retired AS "isRetired"
FROM quasit_workflow_guard WHERE workflow_id = $1 FOR UPDATE`;

/**
 * Lock the workflow, after the workspace and before any row of its polls, its cursors and its occupancy. All that is
 * written of them is written under this lock, so they need none of their own.
 */
export async function lockGuard(session: Queryable, workflowId: string) {
  const { rows } = await guarded(session.query(lockWorkflow, [workflowId]));
  return (rows as Guard[])[0];
}

/** A poll that nobody else decides until the transaction ends. */
export interface LockedPoll {
  readonly heads: WorkspaceHeads;
  readonly guard: Guard;
  readonly attempt: Attempt;
}

/** Lock the workspace, the workflow of the poll and the poll, in this order, or answer nothing if there is no such poll. */
export async function lockPoll(session: Queryable, decisionId: string): Promise<LockedPoll | undefined> {
  const heads = await lockHeads(session);
  // Its workflow never changes, so it can be read before the lock.
  const seen = await readAttempt(session, decisionId);
  const guard = seen && (await lockGuard(session, seen.workflowId));
  const attempt = guard && (await lockAttempt(session, decisionId));
  return attempt && { heads, guard, attempt };
}
