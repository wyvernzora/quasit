import type { Queryable } from "../../store/queryable.js";
import { lockHeads } from "../../store/saved/draft/heads.js";
import { acknowledgeItems, readReview } from "../../store/saved/reviews/store.js";

import type { ReviewReference, UsedReview } from "./examine.js";
import { decodeBasis } from "./form.js";
import type { Reviewing } from "./reviewing.js";

export type AcknowledgementOutcome =
  /** All that the actor accepted of this review by now. */
  | { readonly state: "acknowledged"; readonly acknowledged: readonly string[] }
  | UsedReview
  | {
      readonly state: "refused";
      readonly reason:
        | "unauthorized"
        | "not_found"
        /** Nobody knows yet what there is to accept. */
        | "unfinished"
        /** The review requires no such thing. A finding or a case that did not pass is never among what it does. */
        | "unknown_item";
    };

const refused = (reason: Extract<AcknowledgementOutcome, { state: "refused" }>["reason"]) =>
  ({ state: "refused", reason }) as const;

async function decide(
  session: Queryable,
  { mayPublish }: Reviewing,
  { reviewId, actor }: ReviewReference,
  items: readonly string[],
): Promise<AcknowledgementOutcome> {
  await lockHeads(session);
  if (!(await mayPublish(session, actor))) {
    return refused("unauthorized");
  }
  const stored = await readReview(session, reviewId, actor);
  if (!stored) {
    return refused("not_found");
  }
  if (stored.activationId !== null) {
    return { state: "activated", activationId: stored.activationId };
  }
  return { state: "acknowledged", acknowledged: await acknowledgeItems(session, reviewId, items) };
}

/** Accept what the review requires, each thing by its ID. To accept it again changes nothing. */
export async function acknowledge(
  reviewing: Reviewing,
  reference: ReviewReference,
  items: readonly string[],
): Promise<AcknowledgementOutcome> {
  const { reads, mayPublish } = reviewing;
  if (!(await mayPublish(reads, reference.actor))) {
    return refused("unauthorized");
  }
  const stored = await readReview(reads, reference.reviewId, reference.actor);
  if (!stored) {
    return refused("not_found");
  }
  if (stored.activationId !== null) {
    return { state: "activated", activationId: stored.activationId };
  }
  // Once there, it never changes, so the decision need not read it again.
  const basis = decodeBasis(stored);
  if (!basis) {
    return refused("unfinished");
  }
  const accepted = [...items];
  return accepted.every(item => basis.required.includes(item))
    ? reviewing.decide(({ db }) => decide(db, reviewing, reference, accepted))
    : refused("unknown_item");
}
