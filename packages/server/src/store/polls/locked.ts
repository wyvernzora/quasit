import type { Queryable } from "../queryable.js";
import { lockHeads, type WorkspaceHeads } from "../saved/draft/heads.js";
import { type Guard, lockGuard } from "../saved/operations/guard.js";

import { type Attempt, lockAttempt, readAttempt } from "./attempt.js";

/** A poll that nobody else decides until the transaction ends. */
export interface LockedPoll {
  readonly heads: WorkspaceHeads;
  readonly guard: Guard;
  readonly attempt: Attempt;
}

/**
 * Lock the workspace, the automation of the poll and the poll, in this order, or answer nothing if there is no such
 * poll.
 */
export async function lockPoll(session: Queryable, decisionId: string): Promise<LockedPoll | undefined> {
  const heads = await lockHeads(session);
  // Its automation never changes, so it can be read before the lock.
  const seen = await readAttempt(session, decisionId);
  const guard = seen && (await lockGuard(session, seen.automationId));
  const attempt = guard && (await lockAttempt(session, decisionId));
  return attempt && { heads, guard, attempt };
}
