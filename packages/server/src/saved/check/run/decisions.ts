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
import { type MemberRows, memberRows } from "../../../store/saved/validation/membership.js";
import { waitingActors } from "../../../store/saved/validation/pins.js";
import { type CheckContext, contextIdOf } from "../context.js";
import { CheckGrant } from "../grant.js";
import type { CheckExecution, CheckRequest } from "../queue.js";
import { type CheckRules, contextFor } from "../rules.js";
import type { CheckSubject } from "../subject.js";

import { type PreparedRun, unreadSubject } from "./subject.js";

/** How long an attempt holds. */
const leaseMs = 120_000;

/** How long a check may take, with the end of a process that failed, so that there is time left to store its result. */
export const longestCheckMs = 100_000;

export type ClaimedRun =
  | {
      readonly state: "claimed";
      /** For a copy of the subject, by the authority of the draft or of someone who waits. */
      readonly grant: CheckGrant;
      readonly context: CheckContext;
      readonly claimedAt: number;
    }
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
async function isWanted(session: Queryable, { snapshotId, contextId, scope }: CheckRequest) {
  return scope.kind === "save"
    ? isRequested(session, { snapshotId, contextId, scope })
    : (await waitingActors(session, { snapshotId, contextId, scope })).length > 0;
}

/** Nothing if the draft does not wait for this check, nor anyone who may have it made. */
async function grantFor(session: Queryable, rules: CheckRules, asked: CheckSubject): Promise<CheckGrant | undefined> {
  const subject = structuredClone(asked);
  const { snapshotId, contextId, scope } = subject;
  if (scope.kind === "save") {
    const isAsked = await isRequested(session, { snapshotId, contextId, scope });
    return isAsked ? CheckGrant.forStoredSave({ ...subject, scope }) : undefined;
  }
  // One who waits but may not have the check made any more is no reason to refuse it to another.
  for (const waiting of await waitingActors(session, { snapshotId, contextId, scope })) {
    const grant = await CheckGrant.forActor(subject, waiting, actor => rules.mayCheck(session, actor));
    if (grant) {
      return grant;
    }
  }
  return undefined;
}

/** What is known of the members of a snapshot before their content is read, and the grant to read it. */
export interface GrantedRead {
  readonly grant: CheckGrant;
  readonly rows: MemberRows;
}

/**
 * For a check whose turn has come. Nothing if its snapshot is gone, or if there is nobody left to make it for. That is
 * asked again when the check is claimed, which gives the grant to check.
 */
export async function grantRead(
  session: Queryable,
  rules: CheckRules,
  execution: CheckExecution,
): Promise<GrantedRead | undefined> {
  await lockHeads(session);
  const rows = await memberRows(session, execution.snapshotId);
  const grant = rows && (await grantFor(session, rules, unreadSubject(execution, rows)));
  return grant && { grant, rows };
}

/** The context, if all that a check was made from is as it was. */
async function unchangedContext(session: Queryable, rules: CheckRules, { subject, rows }: PreparedRun) {
  const context = await contextFor(rules, session, subject.scope);
  if (contextIdOf(context) !== subject.contextId) {
    return undefined;
  }
  return isDeepStrictEqual(await memberRows(session, subject.snapshotId), rows) ? context : undefined;
}

export async function claimRun(session: Queryable, rules: CheckRules, run: PreparedRun): Promise<ClaimedRun> {
  await lockAttempts(session);
  const grant = await grantFor(session, rules, run.subject);
  const context = grant && (await unchangedContext(session, rules, run));
  if (!context) {
    return { state: "stale" };
  }
  const expiresAt = await startAttempt(session, attemptOf(run), leaseMs);
  if (expiresAt === undefined) {
    return { state: "busy" };
  }
  return { state: "claimed", grant, context, claimedAt: expiresAt - leaseMs };
}

/**
 * End the attempt and let `write` store what it found, in one transaction. Answers false, and has stored nothing, if
 * the attempt ran out, nobody waits or anything it was made from is another by now. It asks for nobody's permission,
 * since what is stored allows nothing by itself, and whoever goes by it is asked for theirs.
 */
export async function finishRun(
  session: Queryable,
  rules: CheckRules,
  run: PreparedRun,
  write: (session: Queryable) => Promise<void>,
): Promise<boolean> {
  await lockAttempts(session);
  const isHeld = await endAttempt(session, attemptOf(run));
  if (!isHeld || !(await isWanted(session, run.subject)) || !(await unchangedContext(session, rules, run))) {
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
