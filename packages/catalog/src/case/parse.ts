import type { Case, JsonObject } from "./file.js";

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isTargetList = (value: unknown) => Array.isArray(value) && value.every(target => typeof target === "string");

const caseMembers = new Set(["name", "input", "live", "answers", "expect"]);

const isAnswer = (value: unknown) =>
  isObject(value) &&
  Object.keys(value).every(key => key === "input" || key === "output") &&
  isObject(value.output) &&
  (value.input === undefined || isObject(value.input));

/**
 * How many levels below its root a case's JSON may nest, so that no walk of a case's value exhausts the stack. It lies
 * well clear of any bound a driver holds a value to: a case holds its input one level down and a recorded answer's
 * output four, while the TypeScript driver bounds each value at 64 levels below its own root.
 */
export const maxCaseDepth = 128;

/**
 * Whether a JSON value holds only finite numbers, and nothing more than `depth` levels below it. `JSON.parse` reads
 * `1e400` as Infinity, which prints as `null`. The walk keeps its own stack, so no nesting exhausts the call stack.
 */
export function finite(value: unknown, depth = Infinity): boolean {
  const stack: [unknown, number][] = [[value, 0]];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    const [item, level] = next;
    if (level > depth || (typeof item === "number" && !Number.isFinite(item))) {
      return false;
    }
    if (typeof item === "object" && item !== null) {
      for (const child of Object.values(item)) {
        stack.push([child, level + 1]);
      }
    }
  }
  return true;
}

function valueFault(value: JsonObject) {
  if (!finite(value)) {
    return "Expected every number to be finite";
  }
  if (!finite(value, maxCaseDepth)) {
    return `Expected at most ${String(maxCaseDepth)} nested levels`;
  }
  const unknown = Object.keys(value).find(key => !caseMembers.has(key));
  if (unknown !== undefined) {
    return "Unknown member " + JSON.stringify(unknown);
  }
  return undefined;
}

function nameFault({ name }: JsonObject) {
  if (name === undefined) {
    return undefined;
  }
  return typeof name === "string" && name.trim() !== "" && Array.from(name).length <= 120 && !/\p{Cc}/u.test(name)
    ? undefined
    : "Expected name to be a text of 1 to 120 characters, not blank and without control characters";
}

function memberFault({ input = {}, live = [], answers = {}, expect }: JsonObject) {
  if (!isObject(input)) {
    return "Expected input to be an object";
  }
  if (!isTargetList(live)) {
    return "Expected live to be a list of targets";
  }
  if (!isObject(answers) || !Object.values(answers).every(list => Array.isArray(list) && list.every(isAnswer))) {
    return "Expected answers to map each target to a list of { input?, output } objects";
  }
  if (expect !== undefined && !isObject(expect)) {
    return "Expected expect to be an object";
  }
  return undefined;
}

/** The reason a case file's JSON is not a case, or undefined when it is one. */
function caseFault(value: unknown) {
  if (!isObject(value)) {
    return "Expected a JSON object";
  }
  return valueFault(value) ?? nameFault(value) ?? memberFault(value);
}

/** The case a case file's text holds, or the reason it holds none. The server checks each target and answer. */
export function parseCase(text: string): { case: Case } | { fault: string } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { fault: "Expected JSON" };
  }
  const reason = caseFault(value);
  if (reason !== undefined) {
    return { fault: reason };
  }
  const { name, input = {}, live = [], answers = {}, expect } = value as Partial<Case>;
  return {
    case: { ...(name !== undefined && { name }), input, live, answers, ...(expect !== undefined && { expect }) },
  };
}
