type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A case name, which cannot leave its `cases/` directory. */
export const caseName = /^[a-z0-9][a-z0-9_-]*$/;

/** Whether a file in a task's `cases/` is a case file by its name, `<name>.json`. */
export const isCaseFile = (file: string) => file.endsWith(".json") && caseName.test(file.slice(0, -".json".length));

/** One answer of a test run: a recorded call when it has an `input`, otherwise the fixed answer for any input. */
export interface CaseAnswer {
  readonly input?: JsonObject;
  readonly output: JsonObject;
}

/** A saved case of a task: the input of a test run, what the run makes live and answers, and the output it expects. */
export interface Case {
  readonly input: JsonObject;
  readonly live: readonly string[];
  readonly answers: Readonly<Record<string, readonly CaseAnswer[]>>;
  readonly expect?: JsonObject;
}

const members = new Set(["input", "live", "answers", "expect"]);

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
    const [item, at] = next;
    if (at > depth || (typeof item === "number" && !Number.isFinite(item))) return false;
    if (typeof item === "object" && item !== null) for (const child of Object.values(item)) stack.push([child, at + 1]);
  }
  return true;
}

/** The reason a case file's JSON is not a case, or undefined when it is one. */
function fault(value: unknown) {
  if (!isObject(value)) return "Expected a JSON object";
  if (!finite(value)) return "Expected every number to be finite";
  if (!finite(value, maxCaseDepth)) return `Expected at most ${String(maxCaseDepth)} nested levels`;
  const unknown = Object.keys(value).find(key => !members.has(key));
  if (unknown !== undefined) return "Unknown member " + JSON.stringify(unknown);
  const { input = {}, live = [], answers = {}, expect } = value;
  if (!isObject(input)) return "Expected input to be an object";
  if (!Array.isArray(live) || !live.every(target => typeof target === "string"))
    return "Expected live to be a list of targets";
  if (!isObject(answers) || !Object.values(answers).every(list => Array.isArray(list) && list.every(isAnswer)))
    return "Expected answers to map each target to a list of { input?, output } objects";
  if (expect !== undefined && !isObject(expect)) return "Expected expect to be an object";
  return undefined;
}

/** The case a case file's text holds, or the reason it holds none. The server checks each target and answer. */
export function parseCase(text: string): { case: Case } | { fault: string } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { fault: "Expected JSON" };
  }
  const reason = fault(value);
  if (reason !== undefined) return { fault: reason };
  const { input = {}, live = [], answers = {}, expect } = value as Partial<Case>;
  return { case: { input, live, answers, ...(expect !== undefined && { expect }) } };
}

/**
 * The text of a case file: indented JSON with a trailing newline, the members in the order of the format and an empty
 * `live` or `answers` left out, so a saved case diffs well. Every object inside keeps the order of its members, since a
 * task may read them in that order.
 */
export function caseText({ input, live, answers, expect }: Case) {
  const ordered = {
    input,
    ...(live.length > 0 && { live }),
    ...(Object.keys(answers).length > 0 && { answers }),
    ...(expect !== undefined && { expect }),
  };
  return JSON.stringify(ordered, null, 2) + "\n";
}
