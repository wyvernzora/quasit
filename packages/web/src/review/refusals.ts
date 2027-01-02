import { ApiError, describe } from "../api/client.js";

/** Why the server did not do something with a review. */
export interface Refusal {
  readonly title: string;
  readonly text: string;
  /** Whether only a new review helps. */
  readonly needsReview: boolean;
}

const noLonger = "This review does not hold any more.";

/** The reasons of the API after which only a new review helps. */
const overBy: ReadonlyMap<unknown, string> = new Map([
  ["live", "Something else was published, or the settings were changed, since this review was opened."],
  ["context", "The settings, a secret, a connection or its tools changed since this review was opened."],
  ["edited", "Something that this review rests on was saved again since it was opened."],
  ["replaced", "The whole draft was replaced since this review was opened."],
  ["review_expired", "The time of this review is over."],
  ["validation", "The check of this review does not hold any more."],
  ...["candidate", "missing_stamp", "case_proof", "actor", "installation", "restore_epoch"].map(
    reason => [reason, noLonger] as const,
  ),
]);

/** The server checks a candidate whole or not at all, and that of a review never changes. */
const tooLargeBy: ReadonlyMap<unknown, string> = new Map([
  ["report_too_large", "The check finds more than one answer can have. The draft has to become smaller first."],
  ["selection_too_large", "The draft has more than one check can read. It has to become smaller first."],
]);

const staysBy: ReadonlyMap<unknown, string> = new Map([
  ["unfinished", "The server has not finished the review. See what the check found."],
  ["acknowledgement", "Something that nobody could find out is not accepted yet."],
]);

const reasonOf = (error: unknown) => (error instanceof ApiError ? error.details.reason : undefined);

/** Why the review cannot be used any more, or nothing where the error does not say so. */
function overText(error: unknown) {
  const isGone = error instanceof ApiError && error.status === 404;
  return isGone ? noLonger : overBy.get(reasonOf(error));
}

/** A failure in words, with the reason that the API gives beside its code. */
export function failureText(error: unknown) {
  const reason = reasonOf(error);
  return describe(error) + (typeof reason === "string" ? " (" + reason.replaceAll("_", " ") + ")" : "");
}

export const isNothingChanged = (error: unknown) => reasonOf(error) === "nothing_changed";

/** That the review does not hold any more, if the error says so. */
export function overRefusal(error: unknown): Refusal | undefined {
  const tooLarge = tooLargeBy.get(reasonOf(error));
  if (tooLarge !== undefined) {
    return { title: "Too much to check", text: tooLarge, needsReview: true };
  }
  const text = overText(error);
  return text === undefined ? undefined : { title: "This review is over", text, needsReview: true };
}

/** Why nothing was published. An error that is not of the API kept the page from sending the request. */
export function publishRefusal(error: unknown): Refusal {
  const over = overText(error);
  const said = error instanceof ApiError ? "The server refused this: " : "The request could not be sent: ";
  return {
    title: "Publish refused",
    text: over ?? staysBy.get(reasonOf(error)) ?? said + failureText(error),
    needsReview: over !== undefined,
  };
}
