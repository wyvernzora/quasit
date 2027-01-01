import { ApiError, describe, unanswered } from "../api/client.js";
import { refusedText } from "../workflows/actions.js";

const reservedText =
  "A task has the name of a built-in tool, or one that begins with the name of a connection and a slash. Nothing is saved until it has another name.";

/** Why a write failed, in the console's words: the server's refusal, or that it did not answer. */
export function writeFailure(error: unknown) {
  if (unanswered(error)) {
    return "The server did not answer, so the change may not be saved.";
  }
  const isReserved = error instanceof ApiError && error.details.reason === "reserved_name";
  return isReserved ? reservedText : refusedText(describe(error));
}

/** Why a revert could not be stored, which it is until it is tried again. */
export const revertFailure = (error: unknown) =>
  "The revert could not be stored. " +
  (unanswered(error) ? "The server did not answer." : refusedText(describe(error)));

/** While a change is on its way to the server. */
export const savingText = "Saving to the draft…";

/**
 * The Code tab's bar for a file that can be edited: that a change is being saved, or the version the file is,
 * Published while there are no changes, else the draft, which holds the file or does not.
 */
export function barStatus(changed: boolean, holds: boolean, saving: boolean) {
  if (saving) {
    return savingText;
  }
  if (!changed) {
    return "Published. Editing starts a draft.";
  }
  return holds ? "Draft, holds this file" : "Draft, does not hold this file";
}

/** The task header's chip while the draft has changes: how many of its files are the task's. */
export const draftChip = (changed: number) =>
  changed > 0 ? "Draft, " + String(changed) + " changed here" : "Draft, unchanged here";

/** A count of things: "1 file", "3 files". */
export const counted = (count: number, noun: string) => String(count) + " " + noun + (count === 1 ? "" : "s");

/** How many files a revert is of: "1 changed file", "3 changed files". */
const changedFiles = (count: number) => counted(count, "changed file");

/** A changed-task row's count in the header menu: "1 file", "3 files". */
export const fileCount = (count: number) => counted(count, "file");

/** The question before a task only the draft has is reverted, which removes it, and what the toast says after. */
const removeTaskWords = (task: string, count: number) => ({
  title: "Remove " + task + " from the draft?",
  body:
    "It is not published, so its " +
    fileCount(count) +
    (count === 1 ? " is" : " are") +
    " lost. This cannot be undone.",
  done: "Removed " + task + " from the draft.",
});

/** The question before a task Published has is reverted, and what the toast says after. */
const restoreTaskWords = (task: string, count: number) => ({
  title: "Revert " + task + " to Published?",
  body:
    "Its " +
    changedFiles(count) +
    (count === 1 ? " returns" : " return") +
    " to the published version. This cannot be undone.",
  done: "Reverted " + task + " to Published.",
});

/** What Revert task asks and says of a task only the draft has, `added`, or one Published has. */
export const revertTaskWords = (task: string, count: number, added: boolean) =>
  added ? removeTaskWords(task, count) : restoreTaskWords(task, count);

/** The question before every change is reverted, and the toast after. */
export const revertAllWords = (count: number) => ({
  title: "Revert every change?",
  body: "The draft's " + changedFiles(count) + (count === 1 ? " is" : " are") + " discarded. This cannot be undone.",
  done: "Reverted all changes.",
});
