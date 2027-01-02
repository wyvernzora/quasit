import { type CallMode, codes, type Json, matchedText } from "@quasit/core";

import type { RunSelectors } from "../../durable/admission/selectors.js";
import type { FrameBodies, OpenBody } from "../../durable/frames/kinds.js";
import type { RunTrace, ShownStep } from "../../durable/history/inspect/trace.js";
import { rootPath } from "../../durable/interruption/tree.js";
import { stepTags } from "../../durable/step-name.js";
import { targetKey } from "../check/content/notes.js";
import type { ProvenCase } from "../read/case.js";

/** What answered a call of a test. The API document says what each is. */
export type TestedMode = CallMode | "private" | "ran" | "rejected";

/** One call of a test, without anything that was sent or answered. */
export interface TestedCall {
  readonly path: string;
  /** What the target was called when the run was admitted. */
  readonly target: string;
  readonly mode: TestedMode;
  /** The case has recorded answers for the target, and none of them is for this input. */
  readonly isMissed: boolean;
}

/** Why a test neither passed nor failed: it does not show what the case is for. The first that holds is told. */
export type Shortfall =
  /** The saved steps are not all there, are more than are read, or do not agree. */
  | "steps"
  | "missed_answer"
  | "real_call"
  /** A task of a model ran, which only the model answers, whether the test may ask it or not. */
  | "model_request"
  /** Another call that neither the case nor a task of the run answered. */
  | "uncovered_call";

export type Verdict =
  | { readonly outcome: "pending" }
  | { readonly outcome: "passed"; readonly calls: readonly TestedCall[] }
  | {
      readonly outcome: "failed";
      readonly reason: "run_failed" | "other_output";
      readonly calls: readonly TestedCall[];
    }
  | { readonly outcome: "incomplete"; readonly reason: Shortfall; readonly calls: readonly TestedCall[] };

/** A test of a saved case, as it was admitted, and the case in the version that it was admitted with. */
export interface ProvenTest {
  readonly selectors: RunSelectors;
  readonly case: ProvenCase;
}

type Opened = ShownStep & { readonly body: OpenBody };
type End = FrameBodies["result"] | FrameBodies["close"];

const isOpen = (step: ShownStep): step is Opened => !("failure" in step) && "driver" in step.body;

const isEnd = (step: ShownStep): step is ShownStep & { readonly body: End } =>
  !("failure" in step) && (step.tag === stepTags.leafResult || step.tag === stepTags.taskClose);

/** The tasks that had their turn. */
const enteredIn = ({ steps }: RunTrace): ReadonlySet<string> =>
  new Set(steps.filter(({ tag }) => tag === stepTags.taskEnter).map(({ path }) => path));

/**
 * Whether the contract of the target refused the input. Not to be asked of a task that had its turn, whose output can
 * be refused with the same code. Of a tool only the message tells the two apart.
 */
const isRejection = (end: End) =>
  end.status === "failed" &&
  end.error === codes.invalid &&
  (!("chargedBytes" in end) || end.message.startsWith("Invalid arguments for "));

/** What answered the call, by how it ended. Its open says only what was going to answer it. */
function modeOf({ mode = "refused", driver, input }: OpenBody, end: End | undefined): TestedMode {
  // Only a call that ended before its turn has no input, also if the case has an answer for it.
  if (input === undefined) {
    return "refused";
  }
  if (end && isRejection(end)) {
    return "rejected";
  }
  if (mode === "live") {
    // Also if its answer was lost or its end is not saved, since it can have been sent.
    return driver === "host" ? "private" : mode;
  }
  return end?.status === "succeeded" ? mode : "refused";
}

/** The calls of a run, whose targets with recorded answers are `recorded`, by `targetKey`. */
function callsOf(trace: RunTrace, recorded: ReadonlySet<string>): TestedCall[] {
  const entered = enteredIn(trace);
  const ends = new Map(trace.steps.filter(isEnd).map(({ path, body }) => [path, body]));
  const calls = trace.steps.filter(isOpen).filter(({ path }) => path !== rootPath);
  return calls.map(({ path, body }) => {
    const { name, target, mode: planned, input } = body;
    const mode = entered.has(path) ? "ran" : modeOf(body, ends.get(path));
    // Without either the call ended before anybody looked for an answer.
    const isLookedFor = planned !== undefined || input !== undefined;
    const hasRecorded = target !== undefined && recorded.has(targetKey(target));
    const isMissed = hasRecorded && isLookedFor && planned !== "pinned" && mode !== "rejected";
    return { path, target: name, mode, isMissed };
  });
}

/** Whether a task of a model had its turn, the run's own too. What it asked is not saved if the test may not pay. */
function hasModelTask(trace: RunTrace) {
  const entered = enteredIn(trace);
  return trace.steps.some(step => isOpen(step) && step.body.driver === "inference" && entered.has(step.path));
}

const covered: readonly TestedMode[] = ["pinned", "mocked", "ran", "rejected"];

function shortfallOf(trace: RunTrace, calls: readonly TestedCall[]): Shortfall | undefined {
  const shortfalls: Readonly<Record<Shortfall, boolean>> = {
    steps: trace.incomplete.length > 0,
    missed_answer: calls.some(({ isMissed }) => isMissed),
    real_call: calls.some(({ mode }) => mode === "live"),
    model_request: hasModelTask(trace),
    uncovered_call: calls.some(({ mode }) => !covered.includes(mode)),
  };
  return (Object.keys(shortfalls) as Shortfall[]).find(shortfall => shortfalls[shortfall]);
}

const isRootClose = ({ path, tag }: ShownStep) => path === rootPath && tag === stepTags.taskClose;

/** Whether the run gave just what the case expects, by what the engine takes for the same. */
function isExpected({ steps }: RunTrace, { expectedOutputText }: ProvenCase["written"]) {
  const close = steps.find(isRootClose);
  if (expectedOutputText === null || !close || "failure" in close || !("output" in close.body)) {
    return expectedOutputText === null;
  }
  const expected = JSON.parse(expectedOutputText) as Json;
  return matchedText(close.body.output, "exact") === matchedText(expected, "exact");
}

/** What a test of a saved case shows, from the steps that it saved. All that says so of a test asks this. */
export function verdictOf(test: ProvenTest, trace: RunTrace): Verdict {
  if (trace.incomplete.includes("active")) {
    return { outcome: "pending" };
  }
  const answers = test.case.written.fixtures.filter(({ kind }) => kind === "recorded");
  const recorded = new Set(answers.map(({ target }) => targetKey(target)));
  const calls = callsOf(trace, recorded);
  const shortfall = shortfallOf(trace, calls);
  if (shortfall) {
    return { outcome: "incomplete", reason: shortfall, calls };
  }
  if (trace.status !== "SUCCESS") {
    return { outcome: "failed", reason: "run_failed", calls };
  }
  return isExpected(trace, test.case.written)
    ? { outcome: "passed", calls }
    : { outcome: "failed", reason: "other_output", calls };
}
