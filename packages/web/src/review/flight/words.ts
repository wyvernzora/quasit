import { fileCount } from "../../draft/words.js";
import { shortCommit } from "../../runs/words.js";

import type { Dialog } from "./store.js";

/** The toast after a publish: the commit it made, how many files, and the workflows that run it from now on. */
export const publishedText = (commit: string, files: number, workflows: readonly string[]) =>
  "Published " +
  shortCommit(commit) +
  ": " +
  fileCount(files) +
  ". It is the live version now" +
  (workflows.length > 0 ? " for " + workflows.join(", ") : "") +
  ".";

const dialogs = {
  publishing: { title: "Publishing…", body: "The server checks the draft first." },
  unconfirmed: {
    title: "The server did not confirm the publish.",
    body: "The draft is not published so far; the server may still be working on it.",
  },
  unknown: {
    title: "The server did not answer, so it is not known whether the draft was published.",
    body: undefined,
  },
} as const;

/** What the blocking dialog says. */
export const dialogWords = ({ kind }: Dialog) => dialogs[kind];
