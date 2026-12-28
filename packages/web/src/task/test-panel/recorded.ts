import type { RunAnswer } from "../../api/client.js";
import { flatCalls } from "../../trace/tree-rows.js";
import { callTree } from "../../trace/call-tree.js";

/** An entry of a test plan's `answers`: with `input`, it answers a call given that input; without, any call. */
export interface Entry {
  readonly input?: unknown;
  readonly output: unknown;
}

/** The entries a pin sends of the run the test panel was opened from, by target, as `runSource` finds them. */
export type RecordedAnswers = ReadonlyMap<string, readonly Entry[]>;

/** What a test takes from a run: the root's input, when it was recorded, and the entries a pin sends, by target. */
export interface Source {
  readonly input: unknown;
  readonly recorded: RecordedAnswers;
}

/**
 * A JSON value as text in which the order of an object's keys does not count, and `-0` is `0` as `JSON.stringify`
 * writes it, so that two inputs the server takes as equal read as one.
 */
function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    return "[" + value.map(canonical).join(",") + "]";
  }
  if (typeof value !== "object" || value === null) {
    return JSON.stringify(value);
  }
  const keys = Object.keys(value).sort();
  return (
    "{" +
    keys.map(key => JSON.stringify(key) + ":" + canonical((value as Record<string, unknown>)[key])).join(",") +
    "}"
  );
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
type ByInput = Map<string, Map<string, { input: unknown; output: unknown }>>;

type Call = ReturnType<typeof flatCalls>[number]["call"];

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
  if (call.status !== "succeeded" || !call.input || !("value" in call.input)) {
    return;
  }
  if (!call.output || !("value" in call.output)) {
    return;
  }
  const seen = byInput.get(call.name) ?? new Map<string, { input: unknown; output: unknown }>();
  const key = canonical(call.input.value);
  if (!seen.has(key)) {
    seen.set(key, { input: call.input.value, output: call.output.value });
  }
  byInput.set(call.name, seen);
}

/** The entries a pin sends by target: one answer for any input when one input was recorded, else each by its input. */
function recordedEntries(byInput: ByInput) {
  const recorded = new Map<string, readonly Entry[]>();
  for (const [target, seen] of byInput) {
    const distinct = [...seen.values()];
    recorded.set(target, distinct.length === 1 ? distinct.map(({ output }) => ({ output })) : distinct);
  }
  return recorded;
}

/** Whether a pin's entries are one fixed answer, which answers a call with any input. */
export const fixedAnswer = (entries: readonly Entry[] | undefined) =>
  entries?.length === 1 && entries[0] !== undefined && !("input" in entries[0]);

/** The answer a target starts with when it is mocked after its run was chosen: the first it recorded, as JSON. */
export const recordedMocks = (recorded: RecordedAnswers): ReadonlyMap<string, string> =>
  new Map([...recorded].flatMap(([target, [first]]) => (first ? [[target, JSON.stringify(first.output)]] : [])));
