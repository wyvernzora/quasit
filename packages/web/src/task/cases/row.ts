import type { SavedCase } from "../../cases/list.js";
import type { CaseResult } from "../../cases/results.js";
import { canRun, type DraftMark, gotText, resultLooks } from "../../cases/words.js";
import { brief } from "../../trace/call-facts.js";

/** What a case's row shows; one that does not parse is known by its file and cannot run. */
export const caseRow = (saved: SavedCase, result: CaseResult, mark: DraftMark) => ({
  title: canRun(saved) ? saved.name : saved.file,
  sub: saved.file + (mark === undefined ? "" : ", " + mark + " in draft"),
  expects: "case" in saved.parsed ? expectsText(saved.parsed.case.expect) : "Does not parse",
  status: resultLooks[result.status].status,
  last: result.status === "not run" ? "Not run yet" : resultLooks[result.status].word,
  got: result.status === "failed" ? ("reason" in result.got ? "" : "Got ") + gotText(result.got) : undefined,
});

/** A case without an expected output passes on any run that succeeds. */
const expectsText = (expect: Readonly<Record<string, unknown>> | undefined) =>
  "Succeeded" + (expect === undefined ? "" : ": " + brief(expect));
