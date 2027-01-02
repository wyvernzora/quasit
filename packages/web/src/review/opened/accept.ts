import { acknowledgeReview } from "@quasit/api/internal";

import { ApiError, via } from "../../api/client.js";
import { failureText, overRefusal } from "../refusals.js";

import { afterUse } from "./follow.js";
import { addAccepted, openReviewNow, update } from "./store.js";

const isRefusal = (error: unknown) => error instanceof ApiError && error.status < 500;

/** Accept one thing that nobody could find out. To send it twice changes nothing, so it needs no receipt. */
export async function accept(itemId: string) {
  const reviewId = openReviewNow()?.review.reviewId;
  if (reviewId === undefined) {
    return;
  }
  try {
    const answer = await acknowledgeReview(reviewId, { itemIds: [itemId] }, { via });
    if (answer.state === "activated") {
      await afterUse(reviewId);
      return;
    }
    update(reviewId, { acceptError: undefined });
    addAccepted(reviewId, answer.acknowledged);
  } catch (error) {
    const refusal = overRefusal(error);
    const acceptError = isRefusal(error)
      ? "This could not be accepted: " + failureText(error)
      : "It is not known whether this was accepted. Accept it again.";
    update(reviewId, refusal ? { refusal } : { acceptError });
  }
}
