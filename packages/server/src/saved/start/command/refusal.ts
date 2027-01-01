import { codes, QuasitError } from "@quasit/core";

const refusals = {
  /** Not of the form of a request, or its ID is of another restore epoch. */
  malformed: "The request to start a run is malformed",
  /** An integer beyond what a double holds exactly, which would be given to the run as a number near it. */
  inexact_number: "An input or an answer has an integer that is too large to be kept exactly. Write it as a string",
  installation: "The request to start a run is for another installation",
} as const;

export type StartRefusalReason = keyof typeof refusals;

/** Why a request is refused for what it says, whatever is live. It quotes nothing of the request. */
export class StartRefusal extends QuasitError {
  override name = "StartRefusal";

  constructor(
    readonly reason: StartRefusalReason,
    /** The part of the request at fault, as a JSON Pointer. */
    readonly pointer = "",
  ) {
    super(codes.invalid, refusals[reason]);
  }
}
