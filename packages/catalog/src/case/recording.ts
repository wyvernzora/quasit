import { canonical } from "./canonical.js";
import type { Case, CaseAnswer } from "./file.js";
import type { EndedRun, TraceEvent } from "./trace.js";

type Warn = (line: string) => void;

const unrecorded = { fault: "The trace does not hold the inputs and outputs a case needs" };

/** The start of a call, which names the call and its target. */
type CallStarted = TraceEvent & { readonly invocationId: string; readonly name: string };

const isStart = (event: TraceEvent): event is CallStarted => event.type === "started";

/**
 * Whether a call that ran is replayed by running it again: a TypeScript task call, whose own calls are recorded. Every
 * other call is answered: a host or connection tool, which has no revision, an inference task, which would ask its
 * model, and any task call that was itself answered in this run.
 */
const runsAgain = (start: CallStarted) =>
  start.revision !== undefined && start.mode === undefined && start.driver === "typescript";

/**
 * The case that replays a run that succeeded with nothing live: its input, the root output it must give again, and
 * one recorded answer per call that a replay answers, on the input the trace records, which has the binding's `with`
 * merged in. A call that failed has no output to record and is left out with a warning, which says so when a call of
 * an equal input answers it on replay, as is a second answer for an input already recorded. Calls beneath an answered
 * call never happen when it is answered, so they are left out. A trace that lacks what the case needs, such as a
 * redacted output, gives the reason in place of the case.
 */
export function recordedCase(
  { events, incompleteTail }: EndedRun,
  warn: Warn,
): { readonly case: Case } | { readonly fault: string } {
  const finished = new Map(events.filter(({ type }) => type === "finished").map(event => [event.invocationId, event]));
  const [root, ...calls] = events.filter(isStart);
  const values = incompleteTail === true ? undefined : rootValues(root, finished);
  if (!values) {
    return unrecorded;
  }
  // No prototype, so a target such as `constructor` is a key like any other.
  const recorded: RecordedAnswers = {
    answers: Object.create(null) as Record<string, CaseAnswer[]>,
    outputs: new Map(),
  };
  const failed = recordCalls(calls, finished, recorded, warn);
  if (!failed) {
    return unrecorded;
  }
  warnFailedCalls(failed, recorded.outputs, warn);
  return { case: { input: values.input, live: [], answers: recorded.answers, expect: values.output } };
}

type Finished = ReadonlyMap<string | undefined, TraceEvent>;

/** The input and the output of the run's own task, none when the trace does not hold both. */
function rootValues(root: CallStarted | undefined, finished: Finished) {
  const input = root?.input?.value;
  const output = finished.get(root?.invocationId)?.output?.value;
  return input && output && root.parentId === undefined ? { input, output } : undefined;
}

/** The answers of a case by target, and the canonical output first recorded for each target and canonical input. */
interface RecordedAnswers {
  readonly answers: Record<string, CaseAnswer[]>;
  readonly outputs: Map<string, string>;
}

const callKey = (name: string, input: unknown) => JSON.stringify([name, canonical(input)]);

/** Record an answer for each call a replay answers, and return the calls that failed, or none when one is not recorded. */
function recordCalls(calls: readonly CallStarted[], finished: Finished, recorded: RecordedAnswers, warn: Warn) {
  const covered = new Set<string>();
  const failed: CallStarted[] = [];
  for (const start of calls) {
    const end = finished.get(start.invocationId);
    if (start.parentId !== undefined && covered.has(start.parentId)) {
      covered.add(start.invocationId);
    } else if (runsAgain(start)) {
      continue;
    } else if (end?.status !== "succeeded") {
      failed.push(start);
    } else if (recordAnswer(recorded, start, end, warn)) {
      covered.add(start.invocationId);
    } else {
      return undefined;
    }
  }
  return failed;
}

/** Record the answer of one call, unless its input has one, and return whether the trace holds what that takes. */
function recordAnswer(
  { answers, outputs }: RecordedAnswers,
  { name, input }: CallStarted,
  end: TraceEvent,
  warn: Warn,
) {
  const result = end.output?.value;
  if (!input?.value || !result) {
    return false;
  }
  const key = callKey(name, input.value);
  const earlier = outputs.get(key);
  if (earlier === undefined) {
    outputs.set(key, canonical(result));
    (answers[name] ??= []).push({ input: input.value, output: result });
  } else if (earlier !== canonical(result)) {
    warn(
      `Warning: ${JSON.stringify(name)} answered one input differently in two calls, and the case answers both with the first`,
    );
  }
  return true;
}

function warnFailedCalls(failed: readonly CallStarted[], outputs: ReadonlyMap<string, string>, warn: Warn) {
  // A failed call whose input another call answered is answered with that output when the case replays.
  for (const { name, input } of failed) {
    const answered = input?.value !== undefined && outputs.has(callKey(name, input.value));
    warn(
      `Warning: a call of ${JSON.stringify(name)} failed, and ` +
        (answered
          ? "the case answers it with the output of a call of an equal input"
          : "the case holds no answer for it"),
    );
  }
}
