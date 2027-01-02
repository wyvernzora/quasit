import { type Examination, examineReview, type OpenedReview, openReview } from "@quasit/api/internal";

import { ApiError, unanswered, via } from "../../api/client.js";
import { commandOf } from "../../saved/command.js";
import { flush, isPending } from "../../saved/pending.js";
import { refreshWorkspace, workspace } from "../../saved/workspace.js";
import { readChanged } from "../changes/read.js";
import { failureText, isNothingChanged, overRefusal } from "../refusals.js";

import {
  addAccepted,
  enter,
  openReviewNow,
  operationOf,
  type ReviewOpen,
  reviewState,
  type Target,
  update,
} from "./store.js";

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

/** What the screen that asked last wants a review of. */
let wanted: Target = null;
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
    await afterUse(reviewId);
  } else {
    update(reviewId, { look: "done", lookError: undefined, examined });
    addAccepted(reviewId, examined.view.acknowledged);
    void readChanged(reviewId);
  }
}

const shown = (review: OpenedReview, targetId: Target) =>
  ({ step: "open", look: "asking", accepted: new Set<string>(), review, targetId }) as const;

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

/** What follows once a review was used: the page tells that it went back, and of the draft there is another one. */
export async function afterUse(reviewId: string): Promise<void> {
  const now = openReviewNow();
  if (now?.review.reviewId !== reviewId) {
    return;
  }
  if (now.targetId === null || now.targetId !== wanted) {
    return reviewAnew();
  }
  // First, since somebody can open another review while the server is asked.
  enter({ step: "wentBack", targetId: now.targetId });
  await tellIfPublished(now);
}

/** Open a review of what is wanted. What was typed belongs to the draft alone. */
async function open(): Promise<void> {
  const targetId = wanted;
  const left = openReviewNow();
  enter({ step: targetId === null ? "saving" : "opening", targetId });
  if (left) {
    await tellIfPublished(left);
  }
  if (targetId === null && !(await Promise.race([flush(), pause(savedWithinMs).then(() => false)]))) {
    enter({ step: "unsaved", targetId });
    return;
  }
  enter({ step: "opening", targetId });
  const settled = await opening.begin(openReview, ({ requestId }) => ({
    ...operationOf(targetId),
    requestId,
    caseIds: [],
  }));
  if (!settled) {
    // Given up for another one.
    return open();
  }
  if (settled.state === "completed") {
    enter(shown(settled.answer.result, targetId));
  } else {
    const { error } = settled;
    enter(
      isNothingChanged(error) ? { step: "nothing", targetId } : { step: "failed", targetId, error: failureText(error) },
    );
  }
}

let isOpening: Promise<void> | undefined;

/**
 * Open a review of what the screen wants as that is now, for the draft once what is typed is saved. Whoever asks while
 * one is being opened gets that one.
 */
export async function reviewAnew(): Promise<void> {
  isOpening ??= open().finally(() => {
    isOpening = undefined;
  });
  await isOpening;
  await look();
}

let flight: Promise<unknown> = Promise.resolve();

/** Open nothing else for a screen until `work` is over, since why it was refused would go with the review. */
export function holdFor(work: Promise<unknown>) {
  flight = work;
}

/** Have the review that is open kept for its own screen, which comes back into view. */
export function wantOpenOne() {
  wanted = reviewState.snapshot().targetId;
}

/**
 * Whether the open review is shown again as it is. One with a refusal is, so that nobody misses why, but for one that
 * could be published as it is while something typed is not in it.
 */
function isKept({ targetId, refusal, review }: ReviewOpen) {
  if (targetId !== wanted) {
    return false;
  }
  if (targetId !== null || (refusal && (refusal.needsReview || !isPending()))) {
    return true;
  }
  return review.snapshotId === workspace.snapshot().value?.heads.draftId && !isPending();
}

/**
 * As a screen opens: the review that is open if it is still of what the screen is of, else a new one. What was typed
 * while one was being opened is not in it either.
 */
export async function showReview(targetId: Target): Promise<void> {
  wanted = targetId;
  await flight;
  await isOpening;
  if (wanted !== targetId) {
    return;
  }
  const now = openReviewNow();
  await (now && isKept(now) ? look() : reviewAnew());
}

/**
 * Once something else is the Draft or live: what is open stays, since somebody reads it, and the server says whether it
 * still holds. So does that the page went back, which is why something else is live.
 */
export function followHeads(): Promise<void> | undefined {
  const { step } = reviewState.snapshot();
  if (isOpening || step === "wentBack" || commandOf("publish").state() !== "idle") {
    return undefined;
  }
  return step === "open" ? look() : reviewAnew();
}
