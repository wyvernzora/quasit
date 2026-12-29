import type { Files } from "../api/client.js";
import type { DraftFiles } from "../draft/server.js";
import { brief } from "../trace/call-facts.js";

import type { SavedCase } from "./list.js";
import type { CaseResult, Verdict } from "./results.js";

/** Whether a case can run, which one that does not parse cannot. */
export const canRun = ({ parsed }: SavedCase) => "case" in parsed;

/** How a case's last result looks: the run status whose look it has, and its word. */
export const resultLooks = {
  "not run": { status: "notrun", word: "Not run" },
  running: { status: "running", word: "Running" },
  passed: { status: "succeeded", word: "Passed" },
  failed: { status: "failed", word: "Failed" },
} as const satisfies Record<CaseResult["status"], object>;

/** What the draft makes of the case file at `path`, none when it does not hold it or holds Published's text. */
export function draftMark(path: string, draft: DraftFiles, published: Files) {
  if (!draft.has(path) || draft.get(path) === published[path]) {
    return undefined;
  }
  return Object.hasOwn(published, path) ? "changed" : "new";
}

export type DraftMark = ReturnType<typeof draftMark>;

/**
 * What a failed case got: the run's output in brief, or its error and the first call that failed, which need not be
 * what ended the run, or why no run was judged.
 */
export function gotText(got: Extract<Verdict, { status: "failed" }>["got"]) {
  if ("reason" in got) {
    return got.reason;
  }
  if ("error" in got) {
    return got.error + (got.target === undefined ? "" : " after " + got.target + " failed");
  }
  return got.output === undefined ? "no output" : brief(got.output);
}
