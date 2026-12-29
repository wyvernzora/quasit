import { fileCount } from "../../draft/words.js";
import { shortCommit } from "../../runs/words.js";

import type { Dialog } from "./store.js";

/**
 * The toast after a publish: the commit it made, how many files, and the workflows that run it from now on, or, when it
 * is not `live`, that another was deployed since.
 */
export const publishedText = (commit: string, files: number, workflows: readonly string[], live: boolean) =>
  "Published " +
  shortCommit(commit) +
  ": " +
  fileCount(files) +
  (live
    ? ". It is the live version now" + (workflows.length > 0 ? " for " + workflows.join(", ") : "")
    : ". Another commit was deployed since") +
  ".";

/** The toast after a publish without an answer, once the server keeps no draft that could tell. */
export const lostWithDraft =
  "The server did not confirm the publish and keeps no draft any more, so it is not known whether it was published.";

/** The toast after a rebase, which asks to run the changed tasks' cases again when they have any. */
export const rebasedText = (hasCases: boolean) =>
  "Rebased on the latest commit." + (hasCases ? " Run the cases again before you publish." : "");

const dialogs = {
  publishing: { title: "Publishing…", body: "The server checks the draft first." },
  rebasing: { title: "Rebasing…", body: undefined },
  unconfirmed: {
    title: "The server did not confirm the publish.",
    body: "The draft is not published so far; the server may still be working on it.",
  },
  moved: {
    title: "The server did not confirm the publish, and the draft has changed since.",
    body: "Whether it was published is not known here; the task’s History lists what was.",
  },
} as const;

/** What the blocking dialog says. */
export const dialogWords = (dialog: Dialog) =>
  dialog.kind === "unread"
    ? { title: dialog.known, body: dialog.what + " could not be read: " + dialog.error }
    : dialogs[dialog.kind];
