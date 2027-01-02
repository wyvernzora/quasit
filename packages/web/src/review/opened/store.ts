import type { Examination, OpenedReview, SavedTask } from "@quasit/api/internal";

import { createStore } from "../../saved/store.js";
import type { Refusal } from "../refusals.js";

/** What the server found out about the candidate, which the review is of whatever is saved since. */
export type Examined = Exclude<Examination, { readonly state: "activated" }>;

export interface ReviewOpen {
  readonly step: "open";
  readonly review: OpenedReview;
  /** What it found last. Without it nothing is known of the candidate yet. */
  readonly examined?: Examined;
  /** How far the last request to examine it is. It is `late` once the server was asked several times without a result. */
  readonly look: "asking" | "late" | "done" | "failed";
  /** Why a look failed, kept until one succeeds. */
  readonly lookError?: string | undefined;
  /** The items that the server has as accepted. */
  readonly accepted: ReadonlySet<string>;
  /** Why an item may not be accepted yet, though it was asked for. */
  readonly acceptError?: string | undefined;
  /** Why it was not published, or cannot be any more. */
  readonly refusal?: Refusal | undefined;
  /** The changed tasks as before and after, by version, once they are read. One that could not be read is not in it. */
  readonly versions?: ReadonlyMap<string, SavedTask>;
  /** Why they could not be read, if the last attempt failed. */
  readonly versionsError?: string | undefined;
  /** Says that it was published by this activation, for one whose publication was given up before anybody knew. */
  readonly tellPublished?: ((activationId: string) => void) | undefined;
}

export type ReviewState =
  | ReviewOpen
  | { readonly step: "saving" | "unsaved" | "opening" | "nothing" }
  | { readonly step: "failed"; readonly error: string };

const { store, set } = createStore<ReviewState>({ step: "opening" });

/** The one review of the page, kept while other screens are shown, so that no visit opens another of the same Draft. */
export const reviewState = store;
export const enter = set;

/** The review that is open, if one is. */
export function openReviewNow() {
  const state = store.snapshot();
  return state.step === "open" ? state : undefined;
}

/** Change what is known of this review, unless another one is open by now. */
export function update(reviewId: string, next: Partial<ReviewOpen>) {
  const now = openReviewNow();
  if (now?.review.reviewId === reviewId) {
    set({ ...now, ...next });
  }
}

/** Two answers can come in either order, and nothing that was accepted is ever taken back. */
export function addAccepted(reviewId: string, itemIds: readonly string[]) {
  const accepted = new Set([...(openReviewNow()?.accepted ?? []), ...itemIds]);
  update(reviewId, { accepted });
}
