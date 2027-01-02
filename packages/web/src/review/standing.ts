import type { ReviewOpen } from "./opened/store.js";

/** Why nobody can go by this review, or nothing while it stands. */
function notStandingText({ targetId, lookError, refusal }: ReviewOpen) {
  if (refusal?.needsReview) {
    return targetId === null ? "Review the draft again to publish it." : "Review it again to go back.";
  }
  return lookError === undefined
    ? undefined
    : "The check could not be read, so nobody knows whether this review still holds.";
}

/** Why nothing can be accepted, or nothing if it can: the server takes it once nothing else stands in the way. */
export const notAcceptableText = (open: ReviewOpen) =>
  notStandingText(open) ??
  (open.examined?.state === "finished"
    ? undefined
    : "They can be accepted once nothing else stands against the changes.");

/** Why Publish is off, or nothing if it is on. The server decides again when it is asked. */
export function blockedText(open: ReviewOpen) {
  const { examined, accepted } = open;
  const notStanding = notStandingText(open);
  if (notStanding !== undefined) {
    return notStanding;
  }
  if (!examined) {
    return "The check has not ended yet.";
  }
  if (examined.state === "unfinished") {
    return "Something stands against these changes. See the check.";
  }
  const isAccepted = examined.view.required.every(({ itemId }) => accepted.has(itemId));
  return isAccepted ? undefined : "Something that nobody could find out is not accepted yet.";
}
