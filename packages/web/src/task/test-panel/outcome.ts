import type { ToldRun } from "@quasit/api/internal";

import { statusLook, type StatusLook } from "../../runs/status.js";
import { shortRun } from "../../runs/words.js";
import type { Call } from "../../trace/call-tree.js";
import { failedCallText } from "../../trace/failure.js";
import { callsOf } from "../../trace/saved-calls.js";
import { flatCalls } from "../../trace/tree-rows.js";

import type { WatchFailure } from "./run-watch.js";
import type { TestResult } from "./store.js";

/** How a test's button is drawn: as its run stands in the run screens, or as one that is gone or not read so far. */
export function resultLook(
  answer: ToldRun | undefined,
  failure: WatchFailure | undefined,
): Pick<StatusLook, "icon" | "word" | "tone"> {
  if (answer && !failure?.isGone) {
    return statusLook(answer.run.status);
  }
  const word = failure ? (failure.isGone ? "Gone" : "Not read") : "Reading";
  return { icon: failure ? "off" : "clock", word, tone: "text-muted-foreground" };
}

/** The line over a test's calls: its number, its status and what it ran. `versionId` is what the draft has now. */
export function resultCaption(test: TestResult, status: string, versionId: string | undefined) {
  const against =
    test.versionId === versionId
      ? "the draft"
      : "version " + shortRun(test.versionId) + ", which the draft has no more";
  return "Test " + String(test.n) + ", " + statusLook(status).word.toLowerCase() + ", against " + against;
}

/** When it ended, or began where the end is not told, which for a tool it is not: its caller ended after that too. */
const endedAt = ({ startedAt, durationMs = 0 }: Call) => startedAt + durationMs;

/**
 * Why a test failed: by the call that failed first, and of a call and the one that made it the former, else by what the
 * run itself ended with.
 */
export function stoppedLine({ run: { status }, tree }: ToldRun) {
  if (status !== "failed") {
    return undefined;
  }
  const failed = flatCalls(callsOf(tree))
    .map(({ call }) => call)
    .filter(call => call.status === "failed" && (call.errorText ?? call.error) !== undefined)
    .reverse()
    .sort((one, other) => endedAt(one) - endedAt(other))[0];
  const reason = failed ? failedCallText(failed) : tree.error;
  return reason && "Stopped: " + reason;
}

/** The toast when a test ends: its outcome in the run's word and the run it was recorded as. */
export function endText(n: number, { run }: ToldRun) {
  const outcome = run.status === "cancelled" ? "was cancelled" : statusLook(run.status).word.toLowerCase();
  return "Test " + String(n) + " " + outcome + ". Recorded as run " + shortRun(run.runId) + ".";
}
