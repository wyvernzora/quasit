import type { Heads, PublishReceipt, SavedReview } from "./wire.js";

export interface ReviewStanding {
  readonly review: SavedReview;
  readonly heads: Heads;
  /** Of the last publication that was sent, whichever review it was of. */
  readonly receipt?: PublishReceipt | undefined;
  /** Epoch milliseconds. */
  readonly now: number;
}

export interface PublishBlock {
  readonly reason: string;
  readonly needsReview: boolean;
}

/** Why the review cannot be published from here. None is no approval: the server decides when it is asked. */
export function publishBlock({ review, heads, receipt, now }: ReviewStanding): PublishBlock | undefined {
  const { reviewId, candidate, check, expiresAt } = review;
  if (receipt?.state === "pending") {
    return { reason: "A publication is not settled yet.", needsReview: false };
  }
  if (receipt?.result.reviewId === reviewId) {
    return { reason: "This review was published.", needsReview: false };
  }
  if (heads.liveId !== candidate.liveId) {
    const reason = `Live changed from ${candidate.liveId} to ${heads.liveId} since this review.`;
    return { reason, needsReview: true };
  }
  if (now >= expiresAt) {
    return { reason: "This review has expired.", needsReview: true };
  }
  if (check.state !== "passed") {
    return { reason: `The check of ${candidate.snapshotId} has not passed.`, needsReview: false };
  }
  return undefined;
}
