import { codes, QuasitError } from "@quasit/core";

import type { Queryable } from "../../store/queryable.js";
import { readHeads, type WorkspaceHeads } from "../../store/saved/draft/heads.js";
import { draftStamps, type StampKeys, stampKeys } from "../../store/saved/draft/stamps.js";
import { activatedCode } from "../../store/saved/reviews/store.js";
import { readEvidence } from "../../store/saved/validation/evidence.js";
import { contextIdOf } from "../check/context.js";
import { type CheckEvidence, stillHolds } from "../check/run/evidence.js";

import { type Conflict, type Present, type Review, reviewEligibility } from "./basis.js";
import { type ReviewBasis, reviewOf } from "./form.js";
import type { Reviewing } from "./reviewing.js";
import type { StoredReview } from "./stored.js";

/** What was read of a finished review before the lock, none of which ever changes. */
export interface ReviewProof {
  readonly evidence: CheckEvidence;
  /** Of all that the review protects. */
  readonly keys: StampKeys;
}

/** The evidence of a check of the candidate. It never changes, so read it before a decision. */
export async function reviewEvidence(
  { reads }: Pick<Reviewing, "reads">,
  { snapshotId }: Pick<StoredReview, "snapshotId">,
  validationId: string,
) {
  const evidence = await readEvidence(reads, validationId, { snapshotId, scope: { kind: "review" } });
  if (!evidence) {
    throw new QuasitError(codes.internal, "The evidence of a review is missing");
  }
  return evidence;
}

/** What the command that goes by the review says itself. */
export type AskedOf = Pick<Present, "operation" | "actor" | "target">;

/** The snapshot that the command would make live. A rollback names an activation, whose snapshot is looked up again. */
const candidateNow = async (session: Queryable, { snapshotId }: StoredReview, { target }: AskedOf) =>
  target === null ? snapshotId : ((await activatedCode(session, target))?.snapshotId ?? "");

/**
 * Why the review no longer allows what it was made for, by what is so under the lock, or nothing if it does. `stored`
 * was read under the lock, so that its clock is from after the wait.
 */
export async function conflictOf(
  session: Queryable,
  { rules }: Pick<Reviewing, "rules">,
  heads: WorkspaceHeads,
  {
    stored,
    review,
    proof,
    asked,
  }: {
    readonly stored: StoredReview;
    readonly review: Review;
    /** The evidence is missing only where a check found something wrong, and then nothing can be decided by this. */
    readonly proof: Omit<ReviewProof, "evidence"> & { readonly evidence: CheckEvidence | undefined };
    readonly asked: AskedOf;
  },
): Promise<Conflict | undefined> {
  const context = await rules.contextOf(session, { kind: "review" });
  const eligibility = reviewEligibility(review, {
    ...asked,
    ...{ installation: heads.installationId, restoreEpoch: heads.restoreEpoch, live: heads.liveId },
    ...{ context: contextIdOf(context), candidate: await candidateNow(session, stored, asked), now: stored.now },
    ...(review.operation === "publication" && { draft: await draftStamps(session, proof.keys) }),
  });
  if (!eligibility.eligible) {
    return eligibility.reason;
  }
  return !proof.evidence || stillHolds(proof.evidence, context, stored.now) ? undefined : "validation";
}

/**
 * What the last decision would say now, but for what the review still waits for: a case that passed, or something to be
 * accepted. It holds no lock, so it can be overtaken before anyone reads it.
 */
export async function conflictSeen(
  { reads, rules }: Pick<Reviewing, "reads" | "rules">,
  stored: StoredReview,
  rested: Pick<ReviewBasis, "protected">,
  evidence: CheckEvidence | undefined,
): Promise<Conflict | undefined> {
  const { operation, actor, targetId: target } = stored;
  return conflictOf(reads, { rules }, await readHeads(reads), {
    stored,
    review: reviewOf({ ...stored, caseIds: [] }, { protected: rested.protected, cases: [], required: [], blocked: [] }),
    proof: { evidence, keys: stampKeys(rested.protected ?? []) },
    asked: { operation, actor, target },
  });
}
