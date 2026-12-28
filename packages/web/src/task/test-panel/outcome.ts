import type { RunAnswer } from "../../api/client.js";
import { flatCalls } from "../../trace/call-facts.js";
import { endedText, failedCallText, firstFailed, runError } from "../../trace/failure.js";
import { statusLook } from "../../runs/status.js";
import { shortCommit, shortRun } from "../../runs/words.js";
import { type Call, callTree } from "../../trace/call-tree.js";

/** The version a test ran, as the test panel names it: the published commit, short, or the working tree. */
export const againstText = (commit: string | undefined) =>
  commit === undefined ? "Working tree" : "Published " + shortCommit(commit);

/** A test's button: its number and its status in the run screens' word. */
export const resultLabel = (n: number, status: string) => "Test " + String(n) + ", " + statusLook(status).word;

/** The line over a test's calls: its number, its status and the version it ran, the draft when it sent its files. */
export const resultCaption = (n: number, { run }: RunAnswer, draft = false) =>
  "Test " +
  String(n) +
  ", " +
  statusLook(run.status).word.toLowerCase() +
  ", against " +
  (draft ? "the draft" : againstText(run.commit));

/**
 * Why a test did not succeed: the first call of its trace to fail, by its name and the server's text, such as a
 * refused call's; or, for a run that failed before any call, the run's error as the run page words it. None for a
 * run that succeeded, is still running, or recorded no failure.
 */
export function stoppedLine({ run, events }: RunAnswer) {
  if (run.status === "succeeded" || run.status === "running") {
    return undefined;
  }
  const calls = callTree(events, run.status);
  const failed = firstFailed(calls);
  if (failed) {
    return "Stopped: " + failedCallText(failed);
  }
  const error = runError(events, calls);
  return error === undefined ? undefined : endedText(error);
}

/** The tools a test called for real, each name once in the order they were first called, and how many calls. */
export function liveCalls({ run, events }: RunAnswer) {
  const live = flatCalls(callTree(events, run.status)).filter(({ call }) => call.mode === "live");
  return { count: live.length, names: [...new Set(live.map(({ call }) => call.name))] };
}

/**
 * The toast when a test ends: its outcome in the run's word, the run it was recorded as, and the calls it made for
 * real, when it made any.
 */
export function endText(n: number, answer: RunAnswer) {
  const { run } = answer;
  const outcome = run.status === "cancelled" ? "was cancelled" : statusLook(run.status).word.toLowerCase();
  const { count, names } = liveCalls(answer);
  const live =
    count === 0
      ? ""
      : " It made " + String(count) + " live call" + (count === 1 ? "" : "s") + ": " + names.join(", ") + ".";
  return "Test " + String(n) + " " + outcome + ". Recorded as run " + shortRun(run.runId) + "." + live;
}

/**
 * How a test's call was answered, as the panel set it: "Pinned" for a call of a target that was pinned, whichever of
 * its entries answered it, since a target recorded with one input is sent as a fixed answer; else "Mocked" for a fixed
 * answer; none for a call that ran, was made or was refused.
 */
export function answeredWord(call: Call, pinned: ReadonlySet<string>) {
  if (call.mode !== "pinned" && call.mode !== "mocked") {
    return undefined;
  }
  return pinned.has(call.name) || call.mode === "pinned" ? "Pinned" : "Mocked";
}

/** A call's mode in a test, in the console's word: how the panel had it answered, or how the trace says it was made. */
export function modeWord(call: Call, pinned: ReadonlySet<string>) {
  const mode = call.mode ?? "live";
  return answeredWord(call, pinned) ?? mode.charAt(0).toUpperCase() + mode.slice(1);
}
