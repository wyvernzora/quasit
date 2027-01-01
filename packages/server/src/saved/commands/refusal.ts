import { codes, QuasitError } from "@quasit/core";

const refusals = {
  /** Not of the form of a request, or a sequence that no `bigint` column holds. */
  malformed: "The request to save is malformed",
  /** One member, name or alias is given twice where one of the two would have to win. */
  duplicate: "The request to save names one thing twice",
  /** Two edits decide the same of one member, or one removes or discards what another edits. No order is looked for. */
  contradictory: "The request to save has edits that contradict each other",
  /** An edit without the version it was made from, or a case for a task whose version was not read. */
  unlisted: "The request to save edits something without the version that was seen",
  unconfirmed: "Confirm the removal: what was never published can be impossible to recover",
  unknown_task: "The request to save has a case for a task that it does not create",
  ownerless: "The request to save leaves a case without its task",
  reserved_name: "The request to save leaves a task with the name of a tool that is no task",
  /** An integer in a pin beyond what a double holds exactly, which would be saved as a number near it. */
  inexact_number: "A pin has an integer that is too large to be kept exactly. Write it as a string",
  installation: "The request to save is for another installation",
} as const;

export type SaveRefusalReason = keyof typeof refusals;

/**
 * Why a request to save is refused for what it asks, not for something that the draft has in another version. Whether a
 * case is left without its task, or a name is that of a tool, can depend on what is there all the same. It quotes
 * nothing of the request.
 */
export class SaveRefusal extends QuasitError {
  override name = "SaveRefusal";

  constructor(
    readonly reason: SaveRefusalReason,
    /** The part of the request at fault, as a JSON Pointer. */
    readonly pointer = "",
  ) {
    super(codes.invalid, refusals[reason]);
    // Until its stack is read, an error holds what each method on the stack ran on, and so the whole request.
    Reflect.get(this, "stack");
  }
}
