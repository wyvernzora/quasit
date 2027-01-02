import type { CaseVersion } from "@quasit/api/internal";

import { type CaseTest, resultWords } from "../../cases/verdict.js";
import { counted } from "../../draft/words.js";
import type { Members } from "../../saved/members.js";

/** The label of the button that runs every case that can run. */
export const runAllLabel = (count: number) => (count === 1 ? "Run 1 case" : "Run all " + counted(count, "case"));

/** The toast once cases have run: what came of the only one, or how many passed, each as its row tells it. */
export function ranText(cases: readonly CaseVersion[], tests: readonly CaseTest[], now: Members | undefined) {
  const [one, ...others] = cases;
  if (one && others.length === 0) {
    return "Case " + one.name + ": " + resultWords(tests[0], now).text.toLowerCase() + ".";
  }
  const passed = tests.filter(test => resultWords(test, now).status === "succeeded");
  return String(passed.length) + " of " + counted(tests.length, "case") + " passed.";
}
