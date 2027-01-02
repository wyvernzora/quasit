import type { CaseVersion } from "@quasit/api/internal";

import type { RanCases } from "../../cases/tests.js";
import { resultWords } from "../../cases/verdict.js";
import { counted } from "../../draft/words.js";
import type { Members } from "../../saved/members.js";

/** The label of the button that runs every case that can run. */
export const runAllLabel = (count: number) => (count === 1 ? "Run 1 case" : "Run all " + counted(count, "case"));

/**
 * The toast once cases were to be run: what came of the only one, or how many of all passed, each as its row tells it,
 * and how many were not run, and why.
 */
export function ranText(cases: readonly CaseVersion[], { tests, refusals }: RanCases, now: Members | undefined) {
  const notRun = cases.length - tests.length;
  const why = [...new Set(refusals)].join(" ");
  const [one, ...others] = cases;
  if (one && others.length === 0) {
    const name = "Case " + one.name;
    return notRun === 1
      ? name + " was not run: " + why
      : name + ": " + resultWords(tests[0], now).text.toLowerCase() + ".";
  }
  const passed = tests.filter(test => resultWords(test, now).status === "succeeded");
  const ofAll = String(passed.length) + " of " + counted(cases.length, "case") + " passed.";
  return notRun === 0 ? ofAll : ofAll + " " + String(notRun) + (notRun === 1 ? " was" : " were") + " not run: " + why;
}
