import type { CallStarted, Overlay, ReadRun200, RunEvent, RunSummary } from "@quasit/api";

import { canonical } from "../json/canonical.js";
import { startRun, waitForRun } from "../runs/answer.js";
import { ClientError } from "../server/request.js";

import type { FoundCase } from "./search.js";
import { checkCaseName } from "./files.js";

/** Why a replayed run fails its case: the failure code and the first call that failed, or the outputs that differ. */
function verdict({ run, events }: ReadRun200, expected: object | undefined) {
  const [root] = events.filter(event => event.type === "started");
  if (run.status !== "succeeded") {
    return [failureReason(run, events, root)];
  }
  if (expected === undefined) {
    return [];
  }
  return outputReasons(run, events, root, expected);
}

function failureReason(run: RunSummary, events: readonly RunEvent[], root: CallStarted | undefined) {
  // Only a code of the API's own shape is printed, so no control the server sent reaches the terminal.
  const code = events.find(event => event.type === "ended")?.error ?? run.status;
  const withCode = typeof code === "string" && /^[a-z_]{1,64}$/.test(code) ? " with " + code : "";
  const failedCall = events
    .filter(event => event.type === "finished")
    .find(event => event.status === "failed" && event.invocationId !== root?.invocationId);
  const target = events
    .filter(event => event.type === "started")
    .find(event => event.invocationId === failedCall?.invocationId)?.name;
  const atTarget = target === undefined ? "" : " at " + JSON.stringify(target);
  return `The run ${run.runId} failed${withCode}${atTarget}`;
}

function outputReasons(run: RunSummary, events: readonly RunEvent[], root: CallStarted | undefined, expected: object) {
  const end = events
    .filter(event => event.type === "finished")
    .find(event => event.invocationId === root?.invocationId);
  const actual = end?.output?.value;
  // Both print with their keys sorted, as the comparison reads them, so the two lines line up.
  const expectedText = canonical(expected);
  const actualText = actual === undefined ? "none" : canonical(actual);
  return expectedText === actualText
    ? []
    : [`The run ${run.runId} gave another output`, "expected " + expectedText, "actual   " + actualText];
}

/**
 * Replay a case: a test run with its input and answers and no live target, whatever the case names, under `overlay`
 * when given, waited for as `run` waits. Resolves with the reasons it fails, none when the run succeeded with the output the case expects.
 */
export async function replayCase(server: string, { task, name, read }: FoundCase, overlay?: Overlay) {
  try {
    checkCaseName(name);
    const { input, answers, expect } = await read();
    const test = Object.keys(answers).length > 0 ? { answers } : {};
    const runId = await startRun(server, { task, input, test, ...(overlay && { overlay }) });
    return verdict(await waitForRun(server, runId), expect);
  } catch (error) {
    // Whatever goes wrong with one case fails that case alone.
    return [error instanceof ClientError ? error.message : "The case could not be replayed"];
  }
}
