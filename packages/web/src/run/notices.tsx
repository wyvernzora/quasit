import type { SavedRun, ToldRun } from "@quasit/api/internal";

import { Icon } from "../controls/icon.js";
import { isOngoing } from "../runs/status.js";

import { unprovenText } from "./selection.js";

const causes: Readonly<Record<NonNullable<SavedRun["cause"]>, string>> = {
  timeout: "The run was stopped at its time limit.",
  stopped_unknown: "The run was stopped, and it is not known by what.",
};

/** What there is to say of how a run stands or ended that its status and its calls do not. */
export function standingText({ status, cause, skipReason, rawStatus }: SavedRun) {
  switch (status) {
    case "failed":
      return cause && causes[cause];
    case "skipped":
      return "The run did nothing, on purpose" + (skipReason === undefined ? "." : ": " + skipReason);
    case "stopping":
      return "The run may not go on, since it is not known what became of one of its calls.";
    case "interrupted":
      return "The run ended since it is not known what became of one of its calls.";
    case "blocked":
      return "The server does not know the state of this run: " + rawStatus;
    default:
      return undefined;
  }
}

/** Every run that ended without a call misses an end. That tells nothing of one that failed or was stopped by then. */
export function endingWithoutCall({ run: { status }, tree, incomplete }: ToldRun) {
  const hasOtherGap = incomplete.some(why => why !== "missing_end");
  if (tree.calls.length > 0 || hasOtherGap) {
    return undefined;
  }
  return {
    failed: "The run ended before its first call.",
    cancelled: "The run was stopped before its first call.",
  }[status as string];
}

const testText = "This is a test run. The test can have answered its calls in place of the tools.";

/** What is told of how the run stands or ended, and what nothing else on the page would tell of it. */
export function standingTexts(told: ToldRun) {
  const { run, selection, tree } = told;
  const isUntold = selection.state === "unproven" && tree.calls.length === 0;
  const texts = [standingText(run), endingWithoutCall(told), isUntold && unprovenText(selection) + "."];
  return [...texts, run.test && testText].filter(text => typeof text === "string");
}

/** How the run stands or ended, under the header. */
export function Standing({ told }: { readonly told: ToldRun }) {
  const isBad = told.run.status === "failed" || told.run.status === "blocked";
  return standingTexts(told).map(text => (
    <div key={text} className={"flex items-start gap-1.5 font-semibold " + (isBad ? "text-bad" : "text-ink-2")}>
      <Icon name={isBad ? "failed" : "info"} className="mt-0.5" />
      <span>{text}</span>
    </div>
  ));
}

const gaps: Readonly<Record<Exclude<ToldRun["incomplete"][number], "active">, string>> = {
  limit: "The run did more than is shown here. This is only its beginning.",
  missing_end: "The run has ended, and it is not known how it or one of its calls did.",
  contradiction: "What was kept of this run does not agree with itself, so calls can be missing here.",
};

/** Why the calls are not all that the run did. Nothing for what it can still do. */
export function gapTexts(told: ToldRun) {
  const { run, tree, incomplete } = told;
  if (endingWithoutCall(told) !== undefined) {
    return [];
  }
  const texts = incomplete.flatMap(why => (why === "active" ? [] : gaps[why]));
  const isUnexplained = texts.length === 0 && tree.incomplete;
  return isUnexplained ? ["Something of this run is missing here" + (isOngoing(run.status) ? " so far." : ".")] : texts;
}
