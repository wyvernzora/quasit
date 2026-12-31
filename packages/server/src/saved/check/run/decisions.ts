import { isDeepStrictEqual } from "node:util";

import type { Queryable } from "../../../store/queryable.js";
import { isRequested } from "../../../store/saved/draft/check.js";
import { lockHeads } from "../../../store/saved/draft/heads.js";
import {
  type CheckAttempt,
  endAttempt,
  removeExpiredAttempts,
  startAttempt,
} from "../../../store/saved/validation/attempts.js";
import { memberRows } from "../../../store/saved/validation/membership.js";
import { isPinned } from "../../../store/saved/validation/pins.js";
import { type CheckContext, contextIdOf } from "../context.js";
import type { CheckRules } from "../rules.js";

import type { PreparedRun } from "./subject.js";

/** How long an attempt holds. Longer than a check may take, or its result comes too late to count. */
const leaseMs = 120_000;

export type ClaimedRun =
  | { readonly state: "claimed"; readonly context: CheckContext; readonly claimedAt: number }
  /** Another attempt at the same is not over, such as one of a server that went away in the middle of it. */
  | { readonly state: "busy" }
  /** Nobody waits for this check any more, or it would be of something else by now. */
  | { readonly state: "stale" };

/** How every decision on an attempt begins. */
async function lockAttempts(session: Queryable) {
  await lockHeads(session);
  await removeExpiredAttempts(session);
}

const attemptOf = ({ subject, requestKey, subjectDigest }: PreparedRun): CheckAttempt => ({
  attemptId: subject.attemptId,
  snapshotId: subject.snapshotId,
  requestKey,
  subjectDigest,
});

/** Whether the draft waits for this check, or someone who asked for a test or a review does. */
function isWanted(session: Queryable, { snapshotId, contextId, scope }: PreparedRun["subject"]) {
  return scope.kind === "save"
    ? isRequested(session, { snapshotId, contextId, scope })
    : isPinned(session, { snapshotId, contextId, scope });
}

/** The context, if a check of the subject is still wanted and all that it was made from is as it was. */
async function unchangedContext(session: Queryable, rules: CheckRules, { subject, rows }: PreparedRun) {
  if (!(await isWanted(session, subject))) {
    return undefined;
  }
  const context = await rules.contextOf(session, subject.scope);
  if (contextIdOf(context) !== subject.contextId) {
    return undefined;
  }
  return isDeepStrictEqual(await memberRows(session, subject.snapshotId), rows) ? context : undefined;
}

export async function claimRun(session: Queryable, rules: CheckRules, run: PreparedRun): Promise<ClaimedRun> {
  await lockAttempts(session);
  const context = await unchangedContext(session, rules, run);
  if (!context) {
    return { state: "stale" };
  }
  const expiresAt = await startAttempt(session, attemptOf(run), leaseMs);
  return expiresAt === undefined ? { state: "busy" } : { state: "claimed", context, claimedAt: expiresAt - leaseMs };
}

/**
 * End the attempt and let `write` store what it found, in one transaction. Answers false, and has stored nothing, if
 * the attempt ran out or anything it was made from is another by now.
 */
export async function finishRun(
  session: Queryable,
  rules: CheckRules,
  run: PreparedRun,
  write: (session: Queryable) => Promise<void>,
): Promise<boolean> {
  await lockAttempts(session);
  if (!(await endAttempt(session, attemptOf(run))) || !(await unchangedContext(session, rules, run))) {
    return false;
  }
  await write(session);
  return true;
}

/** End the attempt with nothing found, so that the next one need not wait until it runs out. */
export async function abandonRun(session: Queryable, run: PreparedRun) {
  await lockAttempts(session);
  await endAttempt(session, attemptOf(run));
}
