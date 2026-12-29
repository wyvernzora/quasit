import type { CaseResult } from "../../cases/results.js";
import { canRun, gotText, resultLooks } from "../../cases/words.js";
import { counted } from "../../draft/words.js";
import { statusLook } from "../../runs/status.js";

import { type ReviewCase, runnable } from "./listed.js";

/** The line under the panel's title: how many cases failed, else that some run, else how many passed or there are. */
export function casesSummary(cases: readonly ReviewCase[]) {
  const all = runnable(cases);
  const count = (status: CaseResult["status"]) => all.filter(({ result }) => result.status === status).length;
  if (all.length === 0) {
    return cases.length === 0 ? "No cases for these tasks." : "No cases that can run.";
  }
  const total = counted(all.length, "case");
  if (count("failed") > 0) {
    return String(count("failed")) + " of " + total + " failed.";
  }
  if (count("running") > 0) {
    return "Running the cases.";
  }
  return count("passed") > 0
    ? String(count("passed")) + " of " + total + " passed."
    : total + ", not run on this draft yet.";
}

/** A case's row: its mark, its name, and how it stands, what the draft makes of its file and what a failed one got. */
export function caseRow({ saved, result, mark }: ReviewCase) {
  const { status, word } = resultLooks[result.status];
  const { icon, tone } = statusLook(status);
  const drafted = mark === undefined ? "" : ", " + mark + " in this draft";
  const got = result.status === "failed" ? " Got " + gotText(result.got) : "";
  const parses = canRun(saved);
  return {
    ...{ icon, tone, name: parses ? saved.name : saved.file },
    line: (parses ? word : "Does not parse") + drafted + got,
  };
}

/** The toast once the cases have run. */
export const ranText = ({ passed, ran }: { readonly passed: number; readonly ran: number }) =>
  String(passed) + " of " + counted(ran, "case") + " passed on the draft.";
