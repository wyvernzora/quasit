import { dirname } from "node:path";

import { checkCaseName, checkTaskName, readCaseFile } from "./case-files.js";
import type { FoundCase } from "./case-search.js";
import type { Overlay } from "./checkout-overlay.js";
import { canonical } from "./json-equal.js";
import { type RunAnswer, startRun, waitForRun } from "./run-answer.js";
import { ClientError } from "./server-request.js";

/** Why a replayed run fails its case: the failure code and the first call that failed, or the outputs that differ. */
function verdict({ run, events }: RunAnswer, expected: object | undefined) {
  const [root] = events.filter(event => event.type === "started");
  if (run.status !== "succeeded") {
    // Only a code of the API's own shape is printed, so no control the server sent reaches the terminal.
    const code = events.find(event => event.type === "ended")?.error ?? run.status;
    const named = typeof code === "string" && /^[a-z_]{1,64}$/.test(code) ? " with " + code : "";
    const failed = events.find(
      event => event.type === "finished" && event.status === "failed" && event.invocationId !== root?.invocationId,
    );
    const target = events.find(event => event.type === "started" && event.invocationId === failed?.invocationId)?.name;
    const at = target === undefined ? "" : " at " + JSON.stringify(target);
    return [`The run ${run.runId} failed${named}${at}`];
  }
  if (expected === undefined) return [];
  const output = events.find(event => event.type === "finished" && event.invocationId === root?.invocationId)?.output;
  const actual = output?.value;
  // Both print with their keys sorted, as the comparison reads them, so the two lines line up.
  const [want, got] = [canonical(expected), actual === undefined ? "none" : canonical(actual)];
  return want === got ? [] : [`The run ${run.runId} gave another output`, "expected " + want, "actual   " + got];
}

/**
 * Replay a case: a test run with its input and answers and no live target, whatever the case names, under `overlay`
 * when given, waited for as `run` waits. Resolves with the reasons it fails, none when the run succeeded with the output the case expects.
 */
export async function replayCase(server: string, { task, name, path }: FoundCase, overlay?: Overlay) {
  try {
    checkCaseName(name);
    await checkTaskName(dirname(dirname(path)), task);
    const { input, answers, expect } = await readCaseFile(path);
    const test = Object.keys(answers).length > 0 ? { answers } : {};
    const runId = await startRun(server, { task, input, test, ...(overlay && { overlay }) });
    return verdict(await waitForRun(server, runId), expect);
  } catch (error) {
    // Whatever goes wrong with one case, such as JSON nested too deep to send, fails that case alone.
    return [error instanceof ClientError ? error.message : "The case could not be replayed"];
  }
}
