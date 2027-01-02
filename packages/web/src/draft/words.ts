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

/** How many files a revert is of: "1 changed file", "3 changed files". */
const changedFiles = (count: number) => counted(count, "changed file");

/** A changed-task row's count in the header menu: "1 file", "3 files". */
export const fileCount = (count: number) => counted(count, "file");

/** The question before every change is reverted, and the toast after. */
export const revertAllWords = (count: number) => ({
  title: "Revert every change?",
  body: "The draft's " + changedFiles(count) + (count === 1 ? " is" : " are") + " discarded. This cannot be undone.",
  done: "Reverted all changes.",
});
