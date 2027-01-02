import type { SavedTarget, ToldRun } from "@quasit/api/internal";

import { targetKey } from "../draft/task-values.js";
import { exactJson } from "../format/exact-json.js";
import type { GivenAnswers } from "../task/test-panel/run.js";
import type { Call } from "../trace/call-tree.js";
import { callsOf } from "../trace/saved-calls.js";

/** What answered a call of a test, with the name that it had. */
export interface MadeAnswer {
  readonly target: SavedTarget;
  readonly name: string;
  readonly inputText: string;
  readonly outputText: string;
}

export interface MadeCase {
  readonly inputText: string;
  readonly expectedOutputText: string;
  readonly answers: readonly MadeAnswer[];
}

/** Why no case can be made that would show what the test did. */
interface Unmade {
  readonly fault: string;
}

const textOf = (value: unknown) => exactJson(value, 2);

const unmade = (why: string): Unmade => ({ fault: "No case can be made of this test: " + why + "." });

/** The calls that a case comes to. A task that ran in the test runs in the case too, and calls what it called. */
function reachedCalls(call: Call, hasRun: (call: Call) => boolean): readonly Call[] {
  return call.children.flatMap(child => [child, ...(hasRun(child) ? reachedCalls(child, hasRun) : [])]);
}

/** Whether one of the answers that the test was given is for this call. Without its input, any for its task can be. */
const isAnswered = ({ target, input }: Call, given: GivenAnswers) =>
  given.some(
    answer =>
      answer.target.id === target?.id &&
      (answer.kind === "mock" || !input || exactJson(answer.input) === exactJson(input.value)),
  );

/** What answered a call, or why it cannot be answered as it was. */
function answerOf({ name, status, target, input, output, incomplete }: Call): MadeAnswer | Unmade {
  if (!incomplete && status !== "succeeded") {
    return unmade(name + " failed, which no answer of a case can do");
  }
  if (incomplete || !target || !input || !output) {
    return unmade("what " + name + " answered is not told");
  }
  return { target, name, inputText: textOf(input.value), outputText: textOf(output.value) };
}

/** Each answer once, or why the calls of the test cannot be answered alike. */
function answersOf(calls: readonly Call[]): MadeCase["answers"] | Unmade {
  const answers = new Map<string, MadeAnswer>();
  for (const call of calls) {
    const answer = answerOf(call);
    if ("fault" in answer) {
      return answer;
    }
    const key = JSON.stringify([targetKey(answer.target), answer.inputText]);
    if ((answers.get(key)?.outputText ?? answer.outputText) !== answer.outputText) {
      return unmade(call.name + " gave two answers to one input");
    }
    answers.set(key, answer);
  }
  return [...answers.values()];
}

/**
 * The case that repeats a test which succeeded: its input, the output that it gave and the answer to each of its calls,
 * to the very input of the call. `given` are the answers that the test was given, as the run does not tell a task that
 * was answered from one that ran. Where the run does not tell all of this, there is no case.
 */
export function madeCase({ tree, selection, incomplete }: ToldRun, given: GivenAnswers): MadeCase | Unmade {
  const [root] = callsOf(tree);
  if (!root || selection.state === "unproven" || incomplete.length > 0 || tree.incomplete) {
    return unmade("not all of the run is told");
  }
  if (!root.input || !root.output) {
    return unmade((root.input ? "its output" : "its input") + " is not told");
  }
  const hasRun = (call: Call) => call.driver === "typescript" && !isAnswered(call, given);
  const reached = reachedCalls(root, hasRun);
  const answered = reached.filter(call => !hasRun(call));
  const both = reached.filter(hasRun).find(({ target }) => answered.some(call => call.target?.id === target?.id));
  if (both) {
    return unmade(both.name + " both ran and was answered, which no case can do");
  }
  const answers = answersOf(answered);
  return "fault" in answers
    ? answers
    : { inputText: textOf(root.input.value), expectedOutputText: textOf(root.output.value), answers };
}
