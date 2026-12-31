import type { PublishReceipt, SavedReview } from "../../src/review/saved/wire.js";

/** When every example happens, in epoch milliseconds. */
export const observedAt = 1_800_000_000_000;

const installation = { installationId: "i1", restoreEpoch: "1" };

/** The Draft has moved on twice since `review` was made of d41. */
export const savedTwice = {
  ...installation,
  draftId: "d43",
  liveId: "a40",
  draftSeq: "43",
  codeSeq: "41",
  visibleSeq: "43",
};

export const published = { ...savedTwice, liveId: "a44", codeSeq: "42", visibleSeq: "44" };

export const publishedAgain = {
  ...published,
  draftId: "d45",
  liveId: "a46",
  draftSeq: "44",
  codeSeq: "43",
  visibleSeq: "46",
};

export const review: SavedReview = {
  reviewId: "v41",
  reviewer: "fake-reviewer",
  candidate: { snapshotId: "d41", contextId: "x1", liveId: "a40" },
  changedTaskIds: ["t3"],
  check: { state: "passed" },
  expiresAt: observedAt + 3_600_000,
};

export const completed: PublishReceipt = {
  state: "completed",
  requestId: "w43.n6",
  actor: "fake-publisher",
  result: { reviewId: "v41", snapshotId: "d41", liveId: "a44" },
};

export const pending: PublishReceipt = { state: "pending", requestId: "w43.n6" };
