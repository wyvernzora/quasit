import { describe, unanswered } from "../api/client.js";
import { refusedText } from "../workflows/actions.js";

/** Why a write failed, in the console's words: the server's refusal, or that it did not answer. */
export function writeFailure(error: unknown) {
  if (unanswered(error)) {
    return "The server did not answer, so the change may not be saved.";
  }
  return refusedText(describe(error));
}

/** Why a revert could not be stored, which it is until it is tried again. */
export const revertFailure = (error: unknown) =>
  "The revert could not be stored. " +
  (unanswered(error) ? "The server did not answer." : refusedText(describe(error)));

/** While a change is on its way to the server. */
export const savingText = "Saving to the draft…";

/** A count of things: "1 file", "3 files". */
export const counted = (count: number, noun: string) => String(count) + " " + noun + (count === 1 ? "" : "s");
