import { codes, QuasitError } from "@quasit/core";

const refusals = {
  /** Not of the form of a request, or a sequence that no `bigint` column holds. */
  malformed: "The request is malformed",
  message_too_long: "The message has too many bytes",
} as const;

export type ReviewRefusalReason = keyof typeof refusals;

/**
 * Why a request to review, to publish or to dismiss a failure is refused for what it says, whatever is live. It quotes
 * nothing of it.
 */
export class ReviewRefusal extends QuasitError {
  override name = "ReviewRefusal";

  constructor(
    readonly reason: ReviewRefusalReason,
    /** The part of the request at fault, as a JSON Pointer. */
    readonly pointer = "",
  ) {
    super(codes.invalid, refusals[reason]);
    // Until its stack is read, an error holds what each method on the stack ran on, and so the whole request.
    Reflect.get(this, "stack");
  }
}
