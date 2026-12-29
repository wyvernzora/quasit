import type { ReadCommit200 } from "@quasit/api";

import { describe, unanswered } from "../api/client.js";
import { shortCommit } from "../runs/words.js";
import { versionText } from "../version/commit.js";
import { refusedText } from "../workflows/actions.js";

import type { DraftState } from "./store.js";

/** Why a write failed, in the console's words: the server's refusal, or that it did not answer. */
export const writeFailure = (error: unknown) =>
  unanswered(error) ? "The server did not answer, so the change may not be saved." : refusedText(describe(error));

/** Why a revert could not be stored, which it is until it is tried again. */
export const revertFailure = (error: unknown) =>
  "The revert could not be stored. " +
  (unanswered(error) ? "The server did not answer." : refusedText(describe(error)));

/** While a change is on its way to the server. */
export const savingText = "Saving to the draft…";

/** Why a draft cannot be published as it stands, in the Code tab's words, or none when all of it is stored. */
export const blockedText = ({ failure, saving }: Pick<DraftState, "failure" | "saving">) =>
  failure ?? (saving ? savingText : undefined);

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

const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const dayOfYear = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

/**
 * The Published row's second line: the commit's first seven characters, then the day and time it was made in the
 * browser's time zone, "c41a9e2, 12 Dec, 17:05", with the year in another year; just the commit when git read no date.
 */
export function publishedSub(commit: string, committedAt: number | undefined, now: number) {
  if (!committedAt) {
    return shortCommit(commit);
  }
  const sameYear = new Date(committedAt).getFullYear() === new Date(now).getFullYear();
  return (
    shortCommit(commit) + ", " + (sameYear ? day : dayOfYear).format(committedAt) + ", " + time.format(committedAt)
  );
}

/** A count of things: "1 file", "3 files". */
export const counted = (count: number, noun: string) => String(count) + " " + noun + (count === 1 ? "" : "s");

/** The header button's second line while there are changes: "1 changed file", "3 changed files". */
export const changedFiles = (count: number) => counted(count, "changed file");

/** A changed-task row's count in the header menu: "1 file", "3 files". */
export const fileCount = (count: number) => counted(count, "file");

/**
 * The header button's words: while the draft changes any file, the draft and how many; else the version the server
 * runs, as for a draft that holds no files; and, while a write or a revert failed, that it is not stored instead.
 */
export function buttonWords(
  { files, failure, reverting }: Pick<DraftState, "files" | "failure" | "reverting">,
  answer: ReadCommit200,
) {
  const { label, commit } = versionText(answer);
  const words =
    files.size > 0
      ? { draft: true, label: "Draft", sub: changedFiles(files.size) }
      : { draft: false, label, sub: commit };
  const failed = failure !== undefined;
  return { ...words, failed, sub: failed ? notStored(reverting) : words.sub };
}

/** The header button's second line while a write or a revert of the draft failed, in the bad colour. */
export const notStored = (reverting: boolean) => (reverting ? "Revert not stored" : "Change not saved");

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
