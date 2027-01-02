import type { ToldRun } from "@quasit/api/internal";

import { exactJson } from "../format/exact-json.js";
import type { GivenAnswers } from "../task/test-panel/run.js";
import type { Call } from "../trace/call-tree.js";
import { callsOf } from "../trace/saved-calls.js";

/** What answered a call of a test: a task by its ID, or a tool by the name that it had. */
export interface MadeAnswer {
  readonly taskId?: string | undefined;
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
const isAnswered = ({ input }: Call, taskId: string | undefined, given: GivenAnswers) =>
  given.some(
    answer =>
      answer.target.kind === "task" &&
      answer.target.id === taskId &&
      (answer.kind === "mock" || !input || exactJson(answer.input) === exactJson(input.value)),
  );

/** Why a call cannot be answered as it was. */
function faultOf({ name, status, input, output, incomplete }: Call) {
  if (incomplete || (status === "succeeded" && !(input && output))) {
    return "what " + name + " answered is not told";
  }
  return status === "succeeded" ? undefined : name + " failed, which no answer of a case can do";
}

/** Each answer once, or why the calls of the test cannot be answered alike. */
function answersOf(calls: readonly Call[], idOf: (call: Call) => string | undefined): MadeCase["answers"] | Unmade {
  const answers = new Map<string, MadeAnswer>();
  for (const call of calls) {
    const fault = faultOf(call);
    if (fault !== undefined) {
      return unmade(fault);
    }
    const taskId = idOf(call);
    const answer = {
      taskId,
      name: call.name,
      inputText: textOf(call.input?.value),
      outputText: textOf(call.output?.value),
    };
    const key = JSON.stringify([taskId, call.name, answer.inputText]);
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
  const idOf = ({ task, name }: Call) => (task ? selection.tasks.find(each => each.name === name)?.taskId : undefined);
  const hasRun = (call: Call) => call.driver === "typescript" && !isAnswered(call, idOf(call), given);
  const reached = reachedCalls(root, hasRun);
  const answered = reached.filter(call => !hasRun(call));
  const both = reached.filter(hasRun).find(({ name }) => answered.some(call => call.task && call.name === name));
  if (both) {
    return unmade(both.name + " both ran and was answered, which no case can do");
  }
  const answers = answersOf(answered, idOf);
  return "fault" in answers
    ? answers
    : { inputText: textOf(root.input.value), expectedOutputText: textOf(root.output.value), answers };
}
