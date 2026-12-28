import type { Call, Payload } from "../trace/call-tree.js";

type JsonObject = Record<string, unknown>;

/** One entry of a test plan's `answers`: the recorded input and the output a call with that input gets. */
export interface Answer {
  readonly input: JsonObject;
  readonly output: JsonObject;
}

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A payload's value when it was recorded whole, so that nothing hidden stands in for what the call received. */
function whole(payload: Payload | undefined) {
  return payload && !payload.redacted && !payload.redactedPaths?.length && isObject(payload.value)
    ? payload.value
    : undefined;
}

/**
 * The answer a finished call gives a test run: its input and output, for a host or connection tool or an inference
 * task, which a test run pins with a recorded call. Any other call, and one whose values were not recorded whole, has
 * none.
 */
export function answerOf(call: Call): Answer | undefined {
  if (call.status !== "succeeded" || (call.task && call.driver !== "inference")) {
    return undefined;
  }
  const input = whole(call.input);
  const output = whole(call.output);
  return input && output ? { input, output } : undefined;
}

/**
 * The text of a test plan's `answers` with `answer` added under `target`, unless an entry with the same input is there.
 * Text that is empty counts as no answers; any other that is not a JSON object throws.
 */
export function addAnswer(text: string, target: string, answer: Answer): string {
  const parsed: unknown = text.trim() ? JSON.parse(text) : {};
  if (!isObject(parsed)) {
    throw new Error("The answers are not a JSON object");
  }
  const entries = Array.isArray(parsed[target]) ? (parsed[target] as unknown[]) : [];
  const same = (entry: unknown) => isObject(entry) && JSON.stringify(entry.input) === JSON.stringify(answer.input);
  const answers = { ...parsed, [target]: entries.some(same) ? entries : [...entries, answer] };
  return JSON.stringify(answers, null, 2);
}
