import type { ToldRun } from "@quasit/api/internal";

import { targetKey } from "../../../draft/task-values.js";
import { exactJson } from "../../../format/exact-json.js";
import { endingWithoutCall, standingText } from "../../../run/notices.js";
import { statusLook } from "../../../runs/status.js";
import { failureText, outcomeLine } from "../../../trace/call-facts.js";
import type { Call } from "../../../trace/call-tree.js";
import { callsOf } from "../../../trace/saved-calls.js";

/** What a test shows of a call, and how the call ended, which two are compared by. */
export interface Ending {
  readonly text: string;
  /** What is known of the end, each at its own index, with `undefined` for what the run does not tell. */
  readonly end: readonly (string | undefined)[];
  readonly output?: unknown;
}

interface PlacedCall {
  /** The targets from the run's own call down to this one, each with its position among the calls of that target. */
  readonly place: string;
  readonly label: string;
  readonly ending: Ending;
}

export const notTold: Ending = { text: "Not told", end: [undefined] };

/** The place of a run's own call, which another test's is compared with whatever the task is called by then. */
const ownPlace = "";

/** How a call ended. Of an error that a task throws the server tells the code alone, and so no text. */
function outcomeOf({ status, error, errorText, output }: Call) {
  if (status === "succeeded") {
    return [status, output && exactJson(output.value)];
  }
  return status === "unfinished" || status === "running" ? [undefined] : [status, error, errorText];
}

function endingOf(call: Call): Ending {
  const { status, output, incomplete } = call;
  const words = [statusLook(status).word, failureText(call)].filter(text => text !== undefined).join(": ");
  const text = status === "succeeded" ? outcomeLine(call) || notTold.text : words;
  return { text, end: ["called", "", incomplete ? undefined : "", ...outcomeOf(call)], output: output?.value };
}

/** What stopped a run, or `undefined` where that is not known. One that was not stopped has no cause. */
const causeOf = ({ cause }: ToldRun["run"]) => (cause === "stopped_unknown" ? undefined : (cause ?? ""));

/** The run's own call, with how the run ended, which can have been stopped once this call had its end. */
function ownEndingOf(call: Call, run: ToldRun["run"]): Ending {
  const { status } = run;
  const { text, end, output } = endingOf(call);
  const [place, , ...others] = end;
  const why = standingText(run);
  const words = [statusLook(status).word + ".", why, "Its own call: " + text];
  const isOfCall = status === call.status && why === undefined;
  return {
    text: isOfCall ? text : words.filter(one => one !== undefined).join(" "),
    end: [place, status, causeOf(run), ...others],
    output,
  };
}

/** The calls below one, and itself. Each has its target in its place, so that it is found after a rename too. */
function placedCalls(call: Call, run: ToldRun["run"]) {
  const walk = (each: Call, place: string, label: string): PlacedCall[] => {
    const positions = new Map<string, number>();
    const inner = each.children.flatMap(child => {
      const key = child.target ? targetKey(child.target) : JSON.stringify(child.name);
      const position = (positions.get(key) ?? 0) + 1;
      positions.set(key, position);
      const name = child.name + (position > 1 ? ` (${String(position)})` : "");
      return walk(child, place + key + String(position), place === ownPlace ? name : label + " › " + name);
    });
    return [{ place, label, ending: each === call ? ownEndingOf(call, run) : endingOf(each) }, ...inner];
  };
  return walk(call, ownPlace, call.name);
}

/** What stands for the own call of a run that has none. Its status and its cause are all that is told of why. */
function endingBeforeCalls(told: ToldRun): Ending {
  const { run } = told;
  if (endingWithoutCall(told) === undefined) {
    return { ...notTold, end: [undefined, run.status] };
  }
  const why = standingText(run);
  return {
    text: statusLook(run.status).word + " before its first call" + (why === undefined ? "" : ". " + why),
    end: ["not called", run.status, undefined, causeOf(run)],
  };
}

/** A run as it is compared: what it was given, if that is told, its calls, and what it shows of a call that it lacks. */
export function sideOf(told: ToldRun) {
  const { run, tree, incomplete } = told;
  const isWhole = (incomplete.length === 0 && !tree.incomplete) || endingWithoutCall(told) !== undefined;
  const [own] = callsOf(tree);
  return {
    input: own?.input?.value as unknown,
    calls: own
      ? placedCalls(own, run)
      : [{ place: ownPlace, label: run.task ?? "Result", ending: endingBeforeCalls(told) } satisfies PlacedCall],
    lacking: isWhole ? { text: "Not called", end: ["not called"] } : notTold,
  };
}

export type Side = ReturnType<typeof sideOf>;
