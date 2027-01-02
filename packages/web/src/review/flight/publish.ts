import { activateReview, type PublicationCompleted } from "@quasit/api/internal";

import type { ToastKind } from "../../controls/toast.js";
import { commandOf } from "../../saved/command.js";
import { workspace } from "../../saved/workspace.js";
import { activationOf, afterUse, holdFor, look, wantOpenOne } from "../opened/follow.js";
import { openReviewNow, operationOf, type ReviewOpen, update } from "../opened/store.js";
import { publishRefusal, type Refusal } from "../refusals.js";

import { wantFocus } from "./use-focus.js";
import { publishedText } from "./words.js";

/** What the screen shows as Publish now is pressed, which all that is said of the publication is about. */
export interface Shown {
  /** What it calls the version to go back to, if it is not the draft that is published. */
  readonly earlier?: string | undefined;
  readonly message: string;
  /** How many tasks it changes, and the automations that do something else with it. */
  readonly tasks: number;
  readonly automations: readonly string[];
  readonly say: (text: string, kind: ToastKind) => void;
}

const headsNow = () => workspace.snapshot().value?.heads;

/** What became live, as the answer has it. Somebody can have published another version before the page reads that. */
function tell({ result, heads }: PublicationCompleted, { say, ...shown }: Shown) {
  const isLive = [heads, headsNow() ?? heads].every(({ codeSeq }) => BigInt(codeSeq) <= BigInt(result.codeSeq));
  say(publishedText({ ...shown, version: result.codeSeq, isLive }), "draft");
}

/** The same without an answer, when only the version that is live has its number told. */
function tellLate(activationId: string, { say, ...shown }: Shown) {
  const heads = headsNow();
  const isLive = heads?.liveId === activationId;
  say(publishedText({ ...shown, version: isLive ? heads.codeSeq : undefined, isLive }), "draft");
}

/**
 * Tell why a review was not published, and answer whether it is published all the same: one that was given up before can
 * have been carried out since, which is then why this one is refused.
 */
async function isUsedThough(reviewId: string, refusal: Refusal, address: string) {
  const known = openReviewNow()?.refusal;
  // A look can have found meanwhile that the review is over, which says more.
  update(reviewId, { refusal: known?.needsReview ? known : refusal });
  wantFocus("refusal");
  showScreen(address);
  const isUsed = refusal.needsReview && (await activationOf(reviewId)) !== undefined;
  // Somebody can have asked for another one meanwhile.
  if (!isUsed || openReviewNow()?.review.reviewId !== reviewId) {
    return false;
  }
  update(reviewId, { refusal: undefined });
  return true;
}

const refusedTitle = ({ targetId }: ReviewOpen) => (targetId === null ? "Publish refused" : "Going back was refused");

/**
 * Make live what was reviewed, the draft or an earlier version. Its dialog goes by the command, and holds the page still
 * until the outcome is known.
 */
export async function publish(shown: Shown) {
  const now = openReviewNow();
  // The work of another press would be held for in place of the first.
  if (now && commandOf("publish").state() === "idle") {
    const work = activate(now, shown);
    holdFor(work);
    await work;
  }
}

async function activate(now: ReviewOpen, shown: Shown) {
  const { reviewId } = now.review;
  const address = location.hash;
  update(reviewId, { refusal: undefined });
  const settled = await commandOf("publish").begin(activateReview, ({ requestId }) => ({
    ...{ ...operationOf(now.targetId), requestId, reviewId, message: shown.message },
  }));
  const refusal = settled?.state === "refused" ? publishRefusal(settled.error, refusedTitle(now)) : undefined;
  if (refusal && !(await isUsedThough(reviewId, refusal, address))) {
    return;
  }
  wantFocus("title");
  if (settled?.state === "completed") {
    update(reviewId, { tellPublished: undefined });
    tell(settled.answer, shown);
    await afterUse(reviewId);
  } else {
    // Only the server can say whether the review was used.
    update(reviewId, {
      tellPublished: activationId => {
        tellLate(activationId, shown);
      },
    });
    await look();
  }
}

/** The browser's Back can have left the review meanwhile. */
function showScreen(address: string) {
  wantOpenOne();
  if (location.hash !== address) {
    location.replace(address);
  }
}
