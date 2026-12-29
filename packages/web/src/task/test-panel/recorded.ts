import type { TestAnswer } from "@quasit/api";
import { canonical } from "@quasit/catalog/case";

import type { RunAnswer } from "../../api/client.js";
import { flatCalls } from "../../trace/tree-rows.js";
import { type Call, callTree } from "../../trace/call-tree.js";

import type { Modes } from "./modes.js";

/** The entries a pin sends of what the test panel was opened from, by target, as `runSource` finds a run's. */
export type RecordedAnswers = ReadonlyMap<string, TestAnswer[]>;

/**
 * What a test takes from a run or a saved case: the root's input, when it was recorded, the entries a pin sends, by
 * target, and the modes a case sets, none for a run.
 */
export interface Source {
  readonly input: TestAnswer["input"];
  readonly recorded: RecordedAnswers;
  readonly modes?: Modes;
}

/**
 * A run as a test's source: the input its root call was given, and for every target called below the root, the
 * entries a pin of it sends, found once here in one pass over the calls. Of the calls that finished with an output,
 * in the order their starts stand in the trace, each input answers what was recorded for it first. Recorded with one
 * input, that first answer holds for any input, so that the pin holds while the test's input changes; recorded with
 * several, a call with any other input is not answered by the pin. A call that failed, or whose input or output was
 * not recorded, records nothing. A map, since a task may be named as a member every object inherits.
 */
export function runSource({ run, events }: RunAnswer): Source {
  const calls = flatCalls(callTree(events, run.status));
  const byInput: ByInput = new Map();
  const below = calls.filter(({ depth }) => depth > 0).map(({ call }) => call);
  const started = startOrder(events);
  for (const call of below.sort((a, b) => (started.get(a.id) ?? 0) - (started.get(b.id) ?? 0))) {
    recordCall(byInput, call);
  }
  return { input: calls[0]?.call.input?.value, recorded: recordedEntries(byInput) };
}

/** Each target's recorded calls, by their inputs as canonical text. */
type ByInput = Map<string, Map<string, Required<TestAnswer>>>;

// The tree lists a caller's calls before the next call of its own caller, and two calls may start in the same
// millisecond; where each call's first start stands in the trace puts them in order.
function startOrder(events: RunAnswer["events"]) {
  const started = new Map<string, number>();
  events.forEach((event, at) => {
    if (event.type === "started" && !started.has(event.invocationId)) {
      started.set(event.invocationId, at);
    }
  });
  return started;
}

/** Records a call that finished with an input and an output, unless its input already answers its target. */
function recordCall(byInput: ByInput, call: Call) {
  if (call.status !== "succeeded" || !call.input?.value || !call.output?.value) {
    return;
  }
  const seen = byInput.get(call.name) ?? new Map<string, Required<TestAnswer>>();
  const key = canonical(call.input.value);
  if (!seen.has(key)) {
    seen.set(key, { input: call.input.value, output: call.output.value });
  }
  byInput.set(call.name, seen);
}

/** The entries a pin sends by target: one answer for any input when one input was recorded, else each by its input. */
function recordedEntries(byInput: ByInput) {
  const recorded = new Map<string, TestAnswer[]>();
  for (const [target, seen] of byInput) {
    const distinct = [...seen.values()];
    recorded.set(target, distinct.length === 1 ? distinct.map(({ output }) => ({ output })) : distinct);
  }
  return recorded;
}

/** What a new test takes: the input and the modes a panel starts with. */
export const newTest: Source = { input: {}, recorded: new Map() };

/** Whether a pin's entries hold a fixed answer, so that they answer a call with any input. */
export const fixedAnswer = (entries: readonly TestAnswer[] | undefined) =>
  entries?.some(entry => !("input" in entry)) === true;

/** The answer a target starts with when it is mocked after its run or case was chosen: the first it recorded, as JSON. */
export const recordedMocks = (recorded: RecordedAnswers): ReadonlyMap<string, string> =>
  new Map([...recorded].flatMap(([target, [first]]) => (first ? [[target, JSON.stringify(first.output)]] : [])));
