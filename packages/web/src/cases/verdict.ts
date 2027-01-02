import type { SavedTask, TestResult, ToldRun } from "@quasit/api/internal";

import type { Members } from "../saved/members.js";
import { isPrompt } from "../task/test-panel/call-paths.js";
import { stoppedLine } from "../task/test-panel/outcome.js";
import { brief } from "../trace/call-facts.js";

export type JudgedTest = Extract<TestResult, { readonly state: "judged" }>;

/** What is known of the last test of a case: how it stands, why there is no verdict, or the one that the server gave. */
export type CaseTest =
  | { readonly state: "starting" }
  | { readonly state: "running"; readonly runId: string }
  | { readonly state: "unjudged"; readonly text: string; readonly runId?: string }
  | {
      readonly state: "judged";
      readonly runId: string;
      readonly judged: JudgedTest;
      /** The version of each task that the run could reach, unless nobody can tell. */
      readonly versions?: readonly Pick<SavedTask, "taskId" | "versionId">[] | undefined;
      /** What the run ended with, as far as it is told. */
      readonly ending?: string | undefined;
    };

/** What a run ended with: the call that stopped it, or its output in brief. */
export function endingOf(told: ToldRun) {
  // A call of which it is not known what made it can stand in the place of the run's own.
  const output = told.tree.calls.find(({ path }) => !path.includes("/"))?.output;
  return stoppedLine(told) ?? (output && "Got " + brief(output));
}

type Judged = Extract<CaseTest, { readonly state: "judged" }>;

const caseOf = ({ judged }: Judged, { cases }: Members) => cases.find(({ caseId }) => caseId === judged.caseId);

/** Whether a test ran with the versions that the Draft has of the case and of every task that it could reach. */
function isPresent(test: Judged, now: Members) {
  const { judged, versions } = test;
  const { snapshotId, tasks } = now;
  if (caseOf(test, now)?.versionId !== judged.versionId) {
    return false;
  }
  return versions
    ? versions.every(ran => tasks.get(ran.taskId)?.versionId === ran.versionId)
    : judged.snapshotId === snapshotId;
}

/** What stands in the result of a case: the look of a status, words for it, and why it is so. */
interface ResultWords {
  readonly status: string;
  readonly text: string;
  readonly detail?: string | undefined;
}

const namesOf = (calls: JudgedTest["calls"]) => [...new Set(calls.map(({ name }) => name))].join(", ");

/** Why the server does not say whether the case holds. */
function gapText({ reason, calls }: JudgedTest, task: SavedTask | undefined) {
  switch (reason) {
    case "missed_answer":
      return "No answer of the case is for what " + namesOf(calls.filter(({ missed }) => missed)) + " was given.";
    case "uncovered_call": {
      const uncovered = calls.filter(({ mode }) => mode === "private" || mode === "refused");
      return "The case has no answer for " + namesOf(uncovered) + ".";
    }
    case "real_call":
      return "A call may have left the test.";
    case "model_request":
      return isPrompt(task)
        ? "The model of this task answers another way each time, so no case of it can be judged."
        : "It came to a prompt task that the case has no answer for.";
    default:
      return "What is stored of the run is not complete.";
  }
}

const earlier = { passed: "An earlier version passed.", failed: "An earlier version failed.", incomplete: undefined };

function judgedWords(test: Judged, now: Members): ResultWords {
  const { judged, ending } = test;
  if (judged.verdict === "passed") {
    return { status: "succeeded", text: "Passed" };
  }
  if (judged.verdict === "incomplete") {
    return {
      status: "unfinished",
      text: "Not judged",
      detail: gapText(judged, now.tasks.get(caseOf(test, now)?.taskId ?? "")),
    };
  }
  const why = judged.reason === "other_output" ? "The output is another one." : "The run did not succeed.";
  return { status: "failed", text: "Failed", detail: ending ?? why };
}

/** The last result of a case in words. One of other versions than the Draft has is never shown as what the case does now. */
export function resultWords(test: CaseTest | undefined, now: Members | undefined): ResultWords {
  if (!test) {
    return { status: "notrun", text: "Not run yet" };
  }
  switch (test.state) {
    case "starting":
      return { status: "running", text: "Starting" };
    case "running":
      return { status: "running", text: "Running" };
    case "unjudged":
      return { status: "unfinished", text: "No result", detail: test.text };
    default:
      return now && isPresent(test, now)
        ? judgedWords(test, now)
        : { status: "notrun", text: "Not run as it is now", detail: earlier[test.judged.verdict] };
  }
}
