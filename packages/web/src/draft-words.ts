import { describe, unanswered } from "./api.js";
import { refusedText } from "./workflow-actions.js";

/**
 * Why a write failed, in the console's words: the server's refusal, that it did not answer, or, `off`, that it keeps
 * no drafts any more.
 */
export const writeFailure = (error: unknown) =>
  error === "off"
    ? refusedText("The server keeps no drafts.")
    : unanswered(error)
      ? "The server did not answer, so the change may not be saved."
      : refusedText(describe(error));

/** What the toast says when a write made the draft again, after it was published or removed elsewhere. */
export const recreatedText = "The draft was published or removed elsewhere. Started it again with your unsent changes.";

/**
 * The Code tab's bar for a file that can be edited: that a change is being saved, or the version the file is,
 * Published while there are no changes, else the draft, which holds the file or does not.
 */
export function barStatus(changed: boolean, holds: boolean, saving: boolean) {
  if (saving) return "Saving to the draft…";
  if (!changed) return "Published. Editing starts a draft.";
  return holds ? "Draft, holds this file" : "Draft, does not hold this file";
}
