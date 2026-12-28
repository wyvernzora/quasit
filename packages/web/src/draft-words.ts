import { describe, unanswered } from "./api.js";
import { shortCommit } from "./run-words.js";
import { type CommitAnswer, versionText } from "./version.js";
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
  if (!committedAt) return shortCommit(commit);
  const sameYear = new Date(committedAt).getFullYear() === new Date(now).getFullYear();
  return (
    shortCommit(commit) + ", " + (sameYear ? day : dayOfYear).format(committedAt) + ", " + time.format(committedAt)
  );
}

const counted = (count: number, noun: string) => String(count) + " " + noun + (count === 1 ? "" : "s");

/** The header button's second line while there are changes: "1 changed file", "3 changed files". */
export const changedFiles = (count: number) => counted(count, "changed file");

/** A changed-task row's count in the header menu: "1 file", "3 files". */
export const fileCount = (count: number) => counted(count, "file");

/**
 * The header button's words: while the draft changes any file, the draft and how many; else the version the server
 * runs, as for a draft that holds no files.
 */
export function buttonWords(changed: number, answer: CommitAnswer) {
  if (changed > 0) return { draft: true, label: "Draft", sub: changedFiles(changed) };
  const { label, commit } = versionText(answer);
  return { draft: false, label, sub: commit };
}
