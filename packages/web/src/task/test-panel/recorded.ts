import type { ToldRun } from "@quasit/api/internal";

import { exactJson } from "../../format/exact-json.js";
import { shortRun } from "../../runs/words.js";
import type { Call } from "../../trace/call-tree.js";
import { callsOf } from "../../trace/saved-calls.js";
import { flatCalls } from "../../trace/tree-rows.js";

import type { CallPath } from "./call-paths.js";

type JsonObject = Readonly<Record<string, unknown>>;

/** What a pin answers: to one input, or to any without it. */
interface RecordedAnswer {
  readonly input?: JsonObject;
  readonly output: JsonObject;
}

/** What a run has of the calls of one target. */
export interface Recorded {
  readonly answers: readonly RecordedAnswer[];
  /** How many of its calls have no answer, which failed or of which the run does not tell all. */
  readonly unanswered: number;
}

/** The answers of a run by what they are for: the ID of a row's target. */
export type RecordedAnswers = ReadonlyMap<string, Recorded>;

/** What was answered for one target, by its `id`, or else for a task by its ID or a tool by the name that it had. */
interface RecordedTarget extends Recorded {
  readonly id?: string;
  readonly taskId?: string | undefined;
  readonly name: string;
}

/** What a test takes from a run or a saved case. */
export interface RunSource {
  /** What it is of, such as `run 7f3a9c2e`. */
  readonly name: string;
  /** Whether its answers are pinned at once, as they are the whole of what the test may be told. */
  readonly isPinned?: boolean;
  readonly input: JsonObject;
  readonly recorded: readonly RecordedTarget[];
}

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** What a call was given and answered, or nothing of one that failed or of which the run does not tell both. */
function exchangeOf({ status, input, output }: Call) {
  const given: unknown = input?.value;
  const answered: unknown = output?.value;
  return status === "succeeded" && isObject(given) && isObject(answered)
    ? { input: given, output: answered }
    : undefined;
}

/** The first answer to each input, which is one for any input only where no call had another, answered or not. */
function recordedOf(calls: readonly Call[]): Recorded {
  const byInput = new Map<string, Required<RecordedAnswer>>();
  for (const exchange of calls.flatMap(call => exchangeOf(call) ?? [])) {
    const key = exactJson(exchange.input);
    byInput.set(key, byInput.get(key) ?? exchange);
  }
  const answers = [...byInput.values()];
  const unanswered = calls.filter(({ input }) => !byInput.has(exactJson(input?.value))).length;
  const isForAny = answers.length === 1 && unanswered === 0;
  return { answers: isForAny ? answers.map(({ output }) => ({ output })) : answers, unanswered };
}

/**
 * What a test can take from a run, or nothing where its input or its tasks are not told. A call has a name alone: that
 * of a task is found among those that the run was of, since the task can have another one by now.
 */
export function runSource({ run: { runId }, selection, tree }: ToldRun): RunSource | undefined {
  const calls = flatCalls(callsOf(tree)).map(({ call }) => call);
  // A call of which it is not known what made it can stand in the place of the run's own.
  const root = calls.find(({ id }) => !id.includes("/"));
  const input: unknown = root?.input?.value;
  if (selection.state === "unproven" || !isObject(input)) {
    return undefined;
  }
  const inOrder = calls.filter(call => call !== root).sort((one, other) => one.startedAt - other.startedAt);
  const byTarget = Map.groupBy(inOrder, ({ task, name }) => JSON.stringify([task, name]));
  const recorded = [...byTarget.values()].flatMap(ofTarget => {
    const [{ task, name } = { task: false, name: "" }] = ofTarget;
    const told = recordedOf(ofTarget);
    const taskId = task ? (selection.tasks.find(each => each.name === name)?.taskId ?? "") : undefined;
    return told.answers.length > 0 ? [{ taskId, name, ...told }] : [];
  });
  return { name: "run " + shortRun(runId), input, recorded };
}

const isFor = ({ id, taskId, name }: RecordedTarget, { id: rowId, target, node }: CallPath) =>
  id !== undefined
    ? id === rowId
    : target.kind === "task"
      ? target.id === taskId
      : taskId === undefined && node.target === name;

/**
 * The answers of a run or a case for the rows that there are, and the names of what is not for exactly one target of
 * them.
 */
export function recordedFor(rows: readonly CallPath[], source: RunSource | undefined) {
  const answers = new Map<string, Recorded>();
  const left: string[] = [];
  for (const recorded of source?.recorded ?? []) {
    const [target, ...others] = new Set(rows.filter(row => isFor(recorded, row)).map(({ id }) => id));
    if (target === undefined || others.length > 0) {
      left.push(recorded.name);
    } else {
      answers.set(target, recorded);
    }
  }
  return { answers, left };
}

/** Whether a pin's answer holds for a call with any input. */
export const fixedAnswer = (recorded: Recorded | undefined) =>
  recorded?.answers.some(({ input }) => input === undefined) === true;

/** The answer that each target starts with when it is mocked: the first that the run recorded, as JSON. */
export const recordedMocks = (recorded: RecordedAnswers): ReadonlyMap<string, string> =>
  new Map(
    [...recorded].flatMap(
      ([
        id,
        {
          answers: [first],
        },
      ]) => (first ? [[id, exactJson(first.output)]] : []),
    ),
  );
