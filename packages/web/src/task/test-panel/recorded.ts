import type { ToldRun } from "@quasit/api/internal";

import { targetKey } from "../../draft/task-values.js";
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

/** What was answered for one target, which has the `id` of the rows that are of it. */
interface RecordedTarget extends Recorded {
  readonly id: string;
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

/** What a test can take from a run, or nothing where its input or its tasks are not told. */
export function runSource({ run: { runId }, selection, tree }: ToldRun): RunSource | undefined {
  const calls = flatCalls(callsOf(tree)).map(({ call }) => call);
  // A call of which it is not known what made it can stand in the place of the run's own.
  const root = calls.find(({ id }) => !id.includes("/"));
  const input: unknown = root?.input?.value;
  if (selection.state === "unproven" || !isObject(input)) {
    return undefined;
  }
  const inOrder = calls.filter(call => call !== root).sort((one, other) => one.startedAt - other.startedAt);
  const byTarget = Map.groupBy(inOrder, ({ target }) => (target ? targetKey(target) : ""));
  const recorded = [...byTarget].flatMap(([id, ofTarget]) => {
    const told = recordedOf(ofTarget);
    return told.answers.length > 0 ? [{ id, name: ofTarget[0]?.name ?? "", ...told }] : [];
  });
  return { name: "run " + shortRun(runId), input, recorded };
}

/** The answers of a run or a case for the rows that there are, and the names of what is for none of them. */
export function recordedFor(rows: readonly CallPath[], source: RunSource | undefined) {
  const answers = new Map<string, Recorded>();
  const left: string[] = [];
  for (const recorded of source?.recorded ?? []) {
    if (rows.some(({ id }) => id === recorded.id)) {
      answers.set(recorded.id, recorded);
    } else {
      left.push(recorded.name);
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
