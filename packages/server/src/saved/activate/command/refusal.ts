import { codes, QuasitError } from "@quasit/core";

const refusals = {
  /** Not of the form of a request, or a number that no `bigint` column holds. */
  malformed: "The change of the settings is malformed",
  /** Two changes are of one thing. */
  duplicate: "The change of the settings names one thing twice",
  /** An integer beyond what a double holds exactly, which would be saved as a number near it. */
  inexact_number: "An input has an integer that is too large to be kept exactly. Write it as a string",
  secret_name: "A secret's name has 1 to 64 letters, digits, _ and -",
  /** Whoever sends a value must learn nothing of it back, so the message is all there is. */
  secret_value: "A secret's value has 1 to 8192 visible ASCII characters and inner spaces",
  installation: "The change of the settings is for another installation",
} as const;

export type OperationRefusalReason = keyof typeof refusals;

/** Why a request is refused for what it says, whatever is live. It quotes nothing of the request. */
export class OperationRefusal extends QuasitError {
  override name = "OperationRefusal";

  constructor(
    readonly reason: OperationRefusalReason,
    /** The part of the request at fault, as a JSON Pointer. */
    readonly pointer = "",
  ) {
    super(codes.invalid, refusals[reason]);
    // Until its stack is read, an error holds what each method on the stack ran on, and so the values of secrets.
    Reflect.get(this, "stack");
  }
}
