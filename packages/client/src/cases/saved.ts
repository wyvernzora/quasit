import { type Case, type CaseAnswer, caseText, parseCase } from "@quasit/catalog";

import { canonical } from "../json/canonical.js";
import { printable } from "../json/printable.js";
import type { RunAnswer, TraceEvent } from "../runs/answer.js";
import { ClientError, isObject } from "../server/request.js";

import { writeCase } from "./files.js";

type Started = TraceEvent & { readonly invocationId: string; readonly name: string };

const unrecorded = () => new ClientError("The trace does not hold the inputs and outputs a case needs");

/**
 * Whether a call that ran is replayed by running it again: a TypeScript task call, whose own calls are recorded. Every
 * other call is answered: a host or connection tool, which has no revision, an inference task, which would ask its
 * model, and any task call that was itself answered in this run.
 */
const runsAgain = (start: Started) =>
  start.revision !== undefined && start.mode === undefined && start.driver === "typescript";

/**
 * The case that replays a run that succeeded with nothing live: its input, the root output it must give again, and
 * one recorded answer per call that a replay answers, on the input the trace records, which has the binding's `with`
 * merged in. A call that failed has no output to record and is left out with a warning, which says so when a call of
 * an equal input answers it on replay, as is a second answer for an input already recorded. Calls beneath an answered
 * call never happen when it is answered, so they are left out.
 */
export function savedCase({ events, incompleteTail }: RunAnswer, warn: (line: string) => void): Case {
  if (incompleteTail === true) throw unrecorded();
  const finished = new Map(events.flatMap(event => (event.type === "finished" ? [[event.invocationId, event]] : [])));
  const starts = events.filter((event): event is Started => event.type === "started" && event.name !== undefined);
  const [root] = starts;
  const output = finished.get(root?.invocationId)?.output?.value;
  if (!root || root.parentId !== undefined || !isObject(root.input?.value) || !isObject(output)) throw unrecorded();
  // No prototype, so a target such as `constructor` is a key like any other.
  const answers = Object.create(null) as Record<string, CaseAnswer[]>;
  const seen = new Map<string, string>();
  const record = ({ name, input }: Started, end: TraceEvent) => {
    const result = end.output?.value;
    if (!isObject(input?.value) || !isObject(result)) throw unrecorded();
    const key = JSON.stringify([name, canonical(input.value)]);
    const earlier = seen.get(key);
    if (earlier === undefined) {
      seen.set(key, canonical(result));
      (answers[name] ??= []).push({ input: input.value, output: result });
    } else if (earlier !== canonical(result))
      warn(
        `Warning: ${JSON.stringify(name)} answered one input differently in two calls, and the case answers both with the first`,
      );
  };
  const covered = new Set<string>();
  const failed: Started[] = [];
  for (const start of starts.slice(1)) {
    const end = finished.get(start.invocationId);
    if (start.parentId !== undefined && covered.has(start.parentId)) {
      covered.add(start.invocationId);
    } else if (runsAgain(start)) continue;
    else if (end?.status !== "succeeded") failed.push(start);
    else {
      covered.add(start.invocationId);
      record(start, end);
    }
  }
  // A failed call whose input another call answered is answered with that output when the case replays.
  for (const { name, input } of failed) {
    const answered = isObject(input?.value) && seen.has(JSON.stringify([name, canonical(input.value)]));
    warn(
      `Warning: a call of ${JSON.stringify(name)} failed, and ` +
        (answered
          ? "the case answers it with the output of a call of an equal input"
          : "the case holds no answer for it"),
    );
  }
  return { input: root.input.value, live: [], answers, expect: output };
}

/**
 * Save the case that replays a run that succeeded, printing each warning and then where it was written. A case the
 * catalog's rule refuses, such as one a driver recorded deeper than a case may nest, is not written, since no replay
 * could read it.
 */
export async function saveCase(answer: RunAnswer, directory: string, name: string, output: Pick<Console, "error">) {
  if (answer.run.status !== "succeeded") throw new ClientError("The run did not succeed, so no case was saved");
  const warn = (line: string) => {
    output.error(printable(line));
  };
  const saved = savedCase(answer, warn);
  const checked = parseCase(caseText(saved));
  if ("fault" in checked)
    throw new ClientError("The case breaks the rule of a case, so no case was saved: " + checked.fault);
  // The request `quasit test` sends to replay it, which the server reads only up to its body ceiling.
  const { input, answers } = saved;
  const bytes = Buffer.byteLength(JSON.stringify({ task: answer.run.task, input, test: { answers } }));
  if (bytes > 1_048_576)
    warn(
      `Warning: replaying the case sends ${String(bytes)} bytes, more than 1,048,576, so the server's limits.maxBytes must allow it`,
    );
  output.error("Saved the case " + (await writeCase(directory, name, saved)));
}
