import { codes, QuasitError } from "../errors.js";
import type { Json, JsonObject } from "../json.js";
import { snapshotJson } from "../snapshot-json.js";

/** One answer of a test run: a recorded call when it has an `input`, otherwise the fixed answer for any input. */
export interface Answer {
  readonly input?: JsonObject;
  readonly output: JsonObject;
}

/** What a test run does with its calls: the targets, exact or `<prefix>/*`, it makes live, and answers by target. */
export interface TestPlan {
  readonly live?: readonly string[];
  readonly answers?: Readonly<Record<string, readonly Answer[]>>;
}

/** How a call of a test run was answered. A task call that ran has none. */
export type CallMode = "pinned" | "mocked" | "live" | "refused";

/**
 * When the input of a recorded call is that of a call which it answers. By value neither the order of keys nor the sign
 * of a zero counts. Exact inputs differ in nothing that the target could tell apart, in neither of these two either.
 */
type InputMatch = "byValue" | "exact";

/** A text that two JSON values share if they match. */
export function matchedText(value: Json, match: InputMatch): string {
  if (typeof value === "number") {
    return match === "exact" && Object.is(value, -0) ? "-0" : String(value);
  }
  if (typeof value !== "object" || value === null) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map(item => matchedText(item, match)).join(",") + "]";
  }
  const keys = match === "exact" ? Object.keys(value) : Object.keys(value).sort();
  return "{" + keys.map(key => JSON.stringify(key) + ":" + matchedText(value[key] as Json, match)).join(",") + "}";
}

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

interface Answers {
  /** The output of the first recorded entry for each input's text. */
  readonly recorded: ReadonlyMap<string, JsonObject>;
  readonly fixed?: JsonObject;
}

const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);

/** Whether the object has no member but these. */
const only = (value: JsonObject, keys: readonly string[]) => Object.keys(value).every(key => keys.includes(key));

function isAnswer(entry: unknown): entry is JsonObject & { output: JsonObject } {
  return isObject(entry) && only(entry, ["input", "output"]) && isObject(entry.output);
}

/**
 * One target's answers, or undefined when they are not a list of answers with at most one fixed. Throws when an input
 * or an output is not JSON data.
 */
function readAnswers(entries: unknown, match: InputMatch): Answers | undefined {
  if (!isList(entries)) {
    return undefined;
  }
  const recorded = new Map<string, JsonObject>();
  let fixed: JsonObject | undefined;
  for (const entry of entries) {
    if (!isAnswer(entry)) {
      return undefined;
    }
    const output = snapshotJson(entry.output).data;
    if (entry.input === undefined && fixed === undefined) {
      fixed = output;
    } else if (isObject(entry.input)) {
      const key = matchedText(snapshotJson(entry.input).data, match);
      if (!recorded.has(key)) {
        recorded.set(key, output);
      }
    } else {
      return undefined;
    }
  }
  return { recorded, ...(fixed && { fixed }) };
}

/** Each target's answers, without the targets that have none, or undefined when one target's are not answers. */
function answersByTarget(answers: JsonObject, match: InputMatch) {
  const byTarget = new Map<string, Answers>();
  for (const [target, entries] of Object.entries(answers)) {
    const read = readAnswers(entries, match);
    if (!read) {
      return undefined;
    }
    if (read.recorded.size || read.fixed) {
      byTarget.set(target, read);
    }
  }
  return byTarget;
}

/** Read the plan once, from a copy, so the host cannot change it while the run reads it. */
function copyPlan(plan: unknown, match: InputMatch) {
  const copy: unknown = structuredClone(plan);
  if (!isObject(copy) || !only(copy, ["live", "answers"])) {
    return undefined;
  }
  const { live = [], answers = {} } = copy;
  if (!isObject(answers)) {
    return undefined;
  }
  const byTarget = answersByTarget(answers, match);
  if (!byTarget) {
    return undefined;
  }
  if (!isList(live) || !live.every(grant => typeof grant === "string")) {
    return undefined;
  }
  return { live, byTarget };
}

/**
 * The rule of a test run's calls. A plan that is not of the shape above, with no other member anywhere, or has two
 * fixed answers for one target, is `invalid`.
 */
export function callModes(plan: unknown, match: InputMatch = "byValue") {
  let read: ReturnType<typeof copyPlan>;
  try {
    read = copyPlan(plan, match);
  } catch {
    read = undefined;
  }
  if (!read) {
    throw new QuasitError(codes.invalid, "Invalid test plan");
  }
  const { live, byTarget } = read;
  return {
    /** The first recorded answer whose input matches the call's full input, or else the fixed answer. */
    answer(target: string, input: JsonObject) {
      const found = byTarget.get(target);
      const recorded = found?.recorded.get(matchedText(input, match));
      if (recorded) {
        return { mode: "pinned" as const, output: recorded };
      }
      return found?.fixed && { mode: "mocked" as const, output: found.fixed };
    },
    /** Whether the target has at least one answer. */
    answered: (target: string) => byTarget.has(target),
    live: (target: string) =>
      live.some(grant => (grant.endsWith("/*") ? target.startsWith(grant.slice(0, -1)) : grant === target)),
  };
}

export type CallModes = ReturnType<typeof callModes>;
