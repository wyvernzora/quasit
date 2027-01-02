import type { RunSelection, SavedRun, ToldRun } from "@quasit/api/internal";

import type { Call } from "../trace/call-tree.js";

import { unprovenText } from "./selection.js";

/** What running a run again sends: the input of its root, under its task. */
export interface Repeat {
  readonly taskId: string;
  readonly input: Readonly<Record<string, unknown>>;
}

interface RunAgain {
  /** What is sent, if the run can be run again. */
  readonly repeat?: Repeat;
  readonly title?: string;
  readonly note?: string;
}

const isObject = (value: unknown): value is Repeat["input"] =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The call of the run's own task. A call of which it is not known what made it can stand in its place. */
const rootOf = (calls: readonly Call[]) => calls.find(({ id }) => !id.includes("/"));

const liveNote = "Run again runs the task as it is live now, which can be another version than the one that ran here.";

function requestedAgain(selection: RunSelection, calls: readonly Call[]): RunAgain {
  if (selection.state === "unproven") {
    return { title: unprovenText(selection) + ", so it cannot be run again." };
  }
  const input: unknown = rootOf(calls)?.input?.value;
  return isObject(input)
    ? { repeat: { taskId: selection.rootTaskId, input }, title: liveNote, note: liveNote }
    : { title: "The input of this run is not told, so it cannot be run again." };
}

function startedOtherwise({ origin, automation }: SavedRun): RunAgain {
  const by = origin === "trigger" ? automation?.name : "Quasit";
  const who = origin && by ? "This one was started by " + by + "." : "It is not known who started this one.";
  return {
    title: "Only a run a person started can be run again.",
    note: "Run again is only for runs a person started. " + who,
  };
}

/**
 * Whether a run can be run again, which only one a person started by hand can, and the button's title and the note
 * under the calls, as the design words them. A test run is refused without either.
 */
export function runAgain({ run, selection }: Pick<ToldRun, "run" | "selection">, calls: readonly Call[]): RunAgain {
  if (run.origin !== "request") {
    return startedOtherwise(run);
  }
  return run.test ? {} : requestedAgain(selection, calls);
}
