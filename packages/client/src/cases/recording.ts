import type { CallFinished, CallStarted, ReadRun200 } from "@quasit/api";
import type { Case, CaseAnswer } from "@quasit/catalog";

import { canonical } from "../json/canonical.js";
import { ClientError } from "../server/request.js";

type Warn = (line: string) => void;

const unrecorded = () => new ClientError("The trace does not hold the inputs and outputs a case needs");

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
 * call never happen when it is answered, so they are left out.
 */
export function recordedCase({ events, incompleteTail }: ReadRun200, warn: Warn): Case {
  if (incompleteTail === true) {
    throw unrecorded();
  }
  const finished = new Map(events.flatMap(event => (event.type === "finished" ? [[event.invocationId, event]] : [])));
  const starts = events.filter(event => event.type === "started");
  const [root] = starts;
  const output = root && finished.get(root.invocationId)?.output?.value;
  if (!root?.input?.value || root.parentId !== undefined || !output) {
    throw unrecorded();
  }
  // No prototype, so a target such as `constructor` is a key like any other.
  const recorded: RecordedAnswers = {
    answers: Object.create(null) as Record<string, CaseAnswer[]>,
    outputs: new Map(),
  };
  const failed = recordCalls(starts.slice(1), finished, recorded, warn);
  warnFailedCalls(failed, recorded.outputs, warn);
  return { input: root.input.value, live: [], answers: recorded.answers, expect: output };
}

/** The answers of a case by target, and the canonical output first recorded for each target and canonical input. */
interface RecordedAnswers {
  readonly answers: Record<string, CaseAnswer[]>;
  readonly outputs: Map<string, string>;
}

const callKey = (name: string, input: unknown) => JSON.stringify([name, canonical(input)]);

/** Record an answer for each call a replay answers, and return the calls that failed. */
function recordCalls(
  calls: readonly CallStarted[],
  finished: ReadonlyMap<string, CallFinished>,
  recorded: RecordedAnswers,
  warn: Warn,
) {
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
    } else {
      covered.add(start.invocationId);
      recordAnswer(recorded, start, end, warn);
    }
  }
  return failed;
}

function recordAnswer(
  { answers, outputs }: RecordedAnswers,
  { name, input }: CallStarted,
  end: CallFinished,
  warn: Warn,
) {
  const result = end.output?.value;
  if (!input?.value || !result) {
    throw unrecorded();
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
