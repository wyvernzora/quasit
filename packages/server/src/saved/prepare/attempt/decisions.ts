import { randomUUID } from "node:crypto";

import type { Queryable } from "../../../store/queryable.js";
import { lockHeads } from "../../../store/saved/draft/heads.js";
import {
  type Claim,
  claimAttempt,
  expireClaim,
  forgetAttempts,
  type MemberState,
  memberState,
  releaseClaim,
  retireClaim,
} from "../../../store/saved/products/attempts.js";
import { isReferenced, type PreparedMember } from "../../../store/saved/products/members.js";
import { insertOutcome, isStoredOutcome } from "../../../store/saved/products/outcomes.js";
import type { Digest } from "../../identity/ids.js";
import type { TaskDiagnostic, UnavailableReason } from "../outcome.js";
import type { OutcomeContent, OutcomeFacts } from "../stored-outcome.js";

import { delayAfter, retryDelaysMs, standingOf, type Unavailable } from "./standing.js";

/** How long a claim holds. Longer than a preparation may take, or its result comes too late to be stored. */
const leaseMs = 60_000;

/** What one version came to. */
export type TaskResult =
  /** The product is stored, and `readProduct` reads it. */
  | { readonly state: "prepared"; readonly digest: Digest }
  /** The author has to correct the version. */
  | { readonly state: "refused"; readonly diagnostic: TaskDiagnostic }
  /** Another attempt has the version, or the runner has another one. This one was not tried. */
  | { readonly state: "busy" }
  | Unavailable
  /** What is stored cannot be read, or is not what the snapshot says. */
  | { readonly state: "damaged" }
  /** The snapshot no longer selects the version, or the claim of this attempt ran out. It has stored nothing. */
  | { readonly state: "stale" };

/** An outcome that was found. It is made a result once the decision is over. */
type Found = { readonly state: "stored" } & OutcomeFacts;

function foundOutcome({ isOutcomeOfSource, productDigest, diagnostic }: MemberState): Found | TaskResult | undefined {
  if (isOutcomeOfSource === null) {
    return undefined;
  }
  return isOutcomeOfSource ? { state: "stored", productDigest, diagnostic } : { state: "damaged" };
}

/** How every decision on an attempt begins. */
async function lockAttempt(session: Queryable, member: PreparedMember) {
  await lockHeads(session);
  await expireClaim(session, member, retryDelaysMs);
}

/** Claim the version for one attempt, or answer what is known of it already. */
export async function claimMember(
  session: Queryable,
  member: PreparedMember,
): Promise<({ readonly state: "claimed" } & Claim) | Found | TaskResult> {
  await lockAttempt(session, member);
  const state = await memberState(session, member);
  if (!state) {
    return { state: "stale" };
  }
  if (!state.isIntact) {
    return { state: "damaged" };
  }
  const found = foundOutcome(state);
  if (found) {
    return found;
  }
  const standing = standingOf(state.attempt);
  if (standing.state !== "free") {
    return standing;
  }
  const { failures, reason } = standing;
  const claim = { attemptId: randomUUID(), failures, reason };
  await claimAttempt(session, member, claim, leaseMs);
  return { state: "claimed", ...claim };
}

/**
 * Retire the claim while it holds, and store the outcome in the same transaction, so that nobody can take the version
 * over in between. Answers whether it is stored now, by this attempt or, the same one, by another.
 */
export async function finishClaim(
  session: Queryable,
  member: PreparedMember,
  { attemptId }: Claim,
  content: OutcomeContent,
): Promise<"stored" | "stale" | "damaged"> {
  await lockAttempt(session, member);
  const isOwner = await retireClaim(session, member, attemptId);
  if (isOwner && (await insertOutcome(session, member, content))) {
    return "stored";
  }
  if (await isStoredOutcome(session, member, content)) {
    return "stored";
  }
  // An owner that can store nothing beside no outcome has a version that was changed under it.
  return isOwner ? "damaged" : "stale";
}

/** Count a failure of an attempt whose claim still holds. */
export async function failClaim(
  session: Queryable,
  member: PreparedMember,
  { attemptId, failures: before }: Claim,
  reason: UnavailableReason,
): Promise<TaskResult> {
  await lockAttempt(session, member);
  const failures = before + 1;
  const delay = delayAfter(failures);
  const released = await releaseClaim(session, member, { attemptId, failures, reason }, delay);
  if (!released) {
    return { state: "stale" };
  }
  const { retryAt } = released;
  return { state: "unavailable", reason, isExhausted: retryAt === null, ...(retryAt !== null && { retryAt }) };
}

/** Give the claim back as if the version had not been tried. Answers whether it still held. */
export async function returnClaim(session: Queryable, member: PreparedMember, claim: Claim) {
  await lockAttempt(session, member);
  return (await releaseClaim(session, member, claim, undefined)) !== undefined;
}

/** Why the version of a claim is not there. A claim goes with its version. */
export async function explainMissing(session: Queryable, { versionId }: PreparedMember): Promise<TaskResult> {
  await lockHeads(session);
  return { state: (await isReferenced(session, versionId)) ? "damaged" : "stale" };
}

/** Let a version be tried anew whose attempts are used up. Answers whether they were. */
export async function reopenMember(session: Queryable, member: PreparedMember) {
  await lockAttempt(session, member);
  const state = await memberState(session, member);
  if (!state?.isIntact || state.isOutcomeOfSource !== null) {
    return false;
  }
  const standing = standingOf(state.attempt);
  if (standing.state !== "unavailable" || !standing.isExhausted) {
    return false;
  }
  await forgetAttempts(session, member);
  return true;
}
