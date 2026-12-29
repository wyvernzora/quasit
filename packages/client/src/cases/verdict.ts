import type { Overlay } from "@quasit/api";
import { canonical, type Case, type CaseGot, caseVerdict, replayBody } from "@quasit/catalog/case";

import { startRun, waitForRun } from "../runs/answer.js";
import { ClientError } from "../server/request.js";

import type { FoundCase } from "./search.js";
import { checkCaseName } from "./files.js";

/** Why the run `runId` fails its case: the failure code and the first call that failed, or the outputs that differ. */
function reasons(runId: string, got: CaseGot, expected: Case["expect"]) {
  if ("error" in got) {
    // Only a code of the API's own shape is printed, so no control the server sent reaches the terminal.
    const withCode = typeof got.error === "string" && /^[a-z_]{1,64}$/.test(got.error) ? " with " + got.error : "";
    const atTarget = got.target === undefined ? "" : " at " + JSON.stringify(got.target);
    return [`The run ${runId} failed${withCode}${atTarget}`];
  }
  // Both print with their keys sorted, as the comparison reads them, so the two lines line up.
  const actual = got.output === undefined ? "none" : canonical(got.output);
  return [`The run ${runId} gave another output`, "expected " + canonical(expected), "actual   " + actual];
}

/**
 * Replay a case: a test run with its input and answers and no live target, whatever the case names, under `overlay`
 * when given, waited for as `run` waits. Resolves with the reasons it fails, none when the run succeeded with the output the case expects.
 */
export async function replayCase(server: string, { task, name, read }: FoundCase, overlay?: Overlay) {
  try {
    checkCaseName(name);
    const saved = await read();
    const runId = await startRun(server, { ...replayBody(task, saved), ...(overlay && { overlay }) });
    const ended = await waitForRun(server, runId);
    const verdict = caseVerdict(saved, ended);
    return verdict.status === "passed" ? [] : reasons(ended.run.runId, verdict.got, saved.expect);
  } catch (error) {
    // Whatever goes wrong with one case fails that case alone.
    return [error instanceof ClientError ? error.message : "The case could not be replayed"];
  }
}
