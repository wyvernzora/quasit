import { type Examination, examineReview, type OpenedReview, openReview } from "@quasit/api/internal";

import { ApiError, unanswered, via } from "../../api/client.js";
import { commandOf } from "../../saved/command.js";
import { flush, isPending } from "../../saved/pending.js";
import { refreshWorkspace, workspace } from "../../saved/workspace.js";
import { readChanged } from "../changes/read.js";
import { failureText, isNothingChanged, overRefusal } from "../refusals.js";

import { addAccepted, enter, openReviewNow, type ReviewOpen, update } from "./store.js";

export const opening = commandOf("review");

/** Before each time that the server is asked again which was busy or late. */
const pausesMs = [1_000, 3_000, 5_000, 10_000];
/** How long a review waits for what was typed. A save that nobody could confirm ends only where it was typed. */
const savedWithinMs = 10_000;

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Whether an error leaves open what the server is doing, so that it is asked again. */
export const isPassing = (error: unknown) =>
  unanswered(error) || (error instanceof ApiError && [503, 504].includes(error.status));

/** The examination, or nothing if the server did not come to one for as long as somebody waited. */
async function examination(reviewId: string, isWanted: () => boolean): Promise<Examination | undefined> {
  for (const pauseMs of [0, ...pausesMs]) {
    await pause(pauseMs);
    if (!isWanted()) {
      return undefined;
    }
    try {
      return await examineReview(reviewId, {}, { via });
    } catch (error) {
      if (!isPassing(error)) {
        throw error;
      }
    }
  }
  return undefined;
}

let looks = 0;

/**
 * Have the server say how the open review stands. Of two looks the answer of the earlier one is dropped. One that does
 * not hold any more stays as it is, with the reason.
 */
export async function look(): Promise<void> {
  const now = openReviewNow();
  if (!now || now.refusal?.needsReview) {
    return;
  }
  const { reviewId } = now.review;
  looks += 1;
  const mine = looks;
  const isLast = () => mine === looks;
  update(reviewId, { look: "asking" });
  try {
    const examined = await examination(reviewId, isLast);
    if (isLast()) {
      await show(reviewId, examined);
    }
  } catch (error) {
    if (isLast()) {
      fail(reviewId, error);
    }
  }
}

function fail(reviewId: string, error: unknown) {
  // A publication can have been refused meanwhile, which says more.
  const known = openReviewNow()?.refusal;
  const refusal = known?.needsReview ? known : overRefusal(error);
  update(reviewId, refusal ? { look: "done", refusal } : { look: "failed", lookError: failureText(error) });
}

async function show(reviewId: string, examined: Examination | undefined) {
  if (!examined) {
    update(reviewId, { look: "late" });
  } else if (examined.state === "activated") {
    await reviewDraft();
  } else {
    update(reviewId, { look: "done", lookError: undefined, examined });
    addAccepted(reviewId, examined.view.acknowledged);
    void readChanged(reviewId);
  }
}

const shown = (review: OpenedReview) =>
  ({ step: "open", look: "asking", accepted: new Set<string>(), review }) as const;

/** The activation that came of a review, or nothing if none did or the server does not say. */
export async function activationOf(reviewId: string) {
  try {
    const examined = await examineReview(reviewId, {}, { via });
    return examined.state === "activated" ? examined.activationId : undefined;
  } catch {
    return undefined;
  }
}

/** A publication that was given up can have been carried out all the same. */
async function tellIfPublished({ review, tellPublished }: ReviewOpen) {
  const activationId = tellPublished && (await activationOf(review.reviewId));
  if (activationId !== undefined) {
    await refreshWorkspace();
    tellPublished?.(activationId);
  }
}

async function open(): Promise<void> {
  const left = openReviewNow();
  enter({ step: "saving" });
  if (left) {
    await tellIfPublished(left);
  }
  if (!(await Promise.race([flush(), pause(savedWithinMs).then(() => false)]))) {
    enter({ step: "unsaved" });
    return;
  }
  enter({ step: "opening" });
  const settled = await opening.begin(openReview, ({ requestId }) => ({
    ...{ operation: "publication" as const, requestId, caseIds: [] },
  }));
  if (!settled) {
    // Given up for another one.
    return open();
  }
  if (settled.state === "completed") {
    enter(shown(settled.answer.result));
  } else {
    const { error } = settled;
    enter(isNothingChanged(error) ? { step: "nothing" } : { step: "failed", error: failureText(error) });
  }
}

let isOpening: Promise<void> | undefined;

/** Save what is typed, then open a review of the Draft as it is. Whoever asks while one is being opened gets that one. */
export async function reviewDraft(): Promise<void> {
  isOpening ??= open().finally(() => {
    isOpening = undefined;
  });
  await isOpening;
  await look();
}

/**
 * As the screen opens: the review that is open if it is still of the Draft, else a new one. One with a refusal stays, so
 * that nobody misses why, but for one that could be published as it is while something typed is not in it. What was typed
 * while one was being opened is not in it either.
 */
export async function showReview(): Promise<void> {
  await isOpening;
  const now = openReviewNow();
  if (now?.refusal && (now.refusal.needsReview || !isPending())) {
    return look();
  }
  const isOfDraft = now?.review.snapshotId === workspace.snapshot().value?.heads.draftId;
  await (now && isOfDraft && !isPending() ? look() : reviewDraft());
}

/**
 * Once something else is the Draft or live: what is open stays, since somebody reads it, and the server says whether it
 * still holds.
 */
export function followHeads(): Promise<void> | undefined {
  if (isOpening || commandOf("publish").state() !== "idle") {
    return undefined;
  }
  return openReviewNow() ? look() : reviewDraft();
}
