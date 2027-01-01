import type { Queryable } from "../../store/queryable.js";
import { lockHeads } from "../../store/saved/draft/heads.js";
import { stampKeys } from "../../store/saved/draft/stamps.js";
import { finishReview, readReview } from "../../store/saved/reviews/store.js";
import type { CheckEvidence } from "../check/run/evidence.js";

import type { Conflict } from "./basis.js";
import { encodeBasis, type ReviewBasis, reviewOf } from "./form.js";
import type { Reviewing } from "./reviewing.js";
import { conflictOf } from "./standing.js";
import type { StoredReview } from "./stored.js";

/** What a review is to be finished with. */
export interface Established {
  readonly evidence: CheckEvidence;
  readonly basis: ReviewBasis;
}

export type FinishOutcome =
  | { readonly state: "finished"; readonly expiresAt: number }
  /** Another call did so first, with what it had found. */
  | { readonly state: "finished before" }
  | { readonly state: "conflict"; readonly reason: Conflict }
  | { readonly state: "refused"; readonly reason: "unauthorized" | "not_found" };

/** All that the decision needs and that takes its time to make. */
function prepared(stored: StoredReview, { evidence, basis }: Established) {
  const validationId = evidence.subject.attemptId;
  // It cannot be gone by for longer than the evidence can.
  const expiresAt = Math.min(stored.expiresAt, evidence.expiresAt);
  return {
    written: { validationId, expiresAt, basis: encodeBasis({ ...stored, expiresAt, validationId }, basis) },
    // Nobody can have accepted anything yet.
    review: reviewOf({ ...stored, expiresAt }, { ...basis, required: [] }),
    proof: { evidence, keys: stampKeys(basis.protected ?? []) },
  };
}

async function decide(
  session: Queryable,
  reviewing: Reviewing,
  { id, operation, actor, targetId }: StoredReview,
  { written, review, proof }: ReturnType<typeof prepared>,
): Promise<FinishOutcome> {
  const heads = await lockHeads(session);
  if (!(await reviewing.mayPublish(session, actor))) {
    return { state: "refused", reason: "unauthorized" };
  }
  const stored = await readReview(session, id, actor);
  if (!stored) {
    return { state: "refused", reason: "not_found" };
  }
  if (stored.finished) {
    return { state: "finished before" };
  }
  const asked = { operation, actor, target: targetId };
  const reason = await conflictOf(session, reviewing, heads, { stored, review, proof, asked });
  if (reason) {
    return { state: "conflict", reason };
  }
  await finishReview(session, id, written);
  return { state: "finished", expiresAt: written.expiresAt };
}

/**
 * Give the review what it was found to rest on, if all of that is still so. Throws with the code `limit`, before any
 * decision, for more than can be stored.
 */
export function finish(reviewing: Reviewing, stored: StoredReview, established: Established): Promise<FinishOutcome> {
  const ready = prepared(stored, established);
  return reviewing.decide(({ db }) => decide(db, reviewing, stored, ready));
}
