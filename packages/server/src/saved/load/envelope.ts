import type { Answer, JsonObject } from "@quasit/core";

import type { RunSelectors } from "../../durable/admission/selectors.js";
import type { EnvelopeBody, TestRules } from "../../durable/frames/kinds.js";
import type { SavedRunBody } from "../../durable/frames/saved-run/body.js";
import { targetKey } from "../check/content/notes.js";
import type { Target } from "../link/target.js";
import type { ProvenCase } from "../read/case.js";
import { RunRefusal } from "../read/refusal.js";

const parsed = (text: string) => JSON.parse(text) as JsonObject;

interface TargetAnswer extends Answer {
  readonly target: Target;
}

/** What a saved case answers, as a test has it that is given its answers. One that answers for nothing is left out. */
const answersIn = ({ written }: ProvenCase): readonly TargetAnswer[] =>
  written.fixtures.flatMap(fixture => {
    const { target } = fixture.link;
    if (target.kind === "unresolved") {
      return [];
    }
    const input = fixture.kind === "recorded" && { input: parsed(fixture.inputText) };
    return [{ target, ...input, output: parsed(fixture.outputText) }];
  });

/** The answers by the name that a target has in the run. One of what no task of the run calls is never used. */
function answersByName(tasks: RunSelectors["tasks"], given: readonly TargetAnswer[]) {
  const names = new Map(tasks.flatMap(({ bindings }) => bindings.map(one => [targetKey(one.target), one.name])));
  const answers = new Map<string, Answer[]>();
  for (const { target, input, output } of given) {
    const name = names.get(targetKey(target));
    if (name !== undefined) {
      const known = answers.get(name) ?? [];
      known.push({ ...(input && { input }), output });
      answers.set(name, known);
    }
  }
  return Object.fromEntries(answers);
}

/** What a saved case answers in a run that selected these tasks, by the name that each target has there. */
export const answersOfCase = ({ tasks }: Pick<RunSelectors, "tasks">, given: ProvenCase) =>
  answersByName(tasks, answersIn(given));

/** What the test may really call beside its tasks, which run unless they are answered. */
const liveTools = (tasks: RunSelectors["tasks"]) => {
  const allowed = tasks.flatMap(({ bindings }) => bindings.filter(one => one.allowed && one.target.kind !== "task"));
  return [...new Set(allowed.map(({ name }) => name))];
};

function testRules({ selectors, test }: SavedRunBody, given: ProvenCase | null): TestRules | undefined {
  if (!test) {
    return undefined;
  }
  const { tasks } = selectors;
  const answers = test.answers ?? (given ? answersIn(given) : []);
  return {
    live: liveTools(tasks),
    answers: answersByName(tasks, answers),
    modelGrants: test.modelGrants.flatMap(({ taskId, version, ...grant }) =>
      tasks
        .filter(task => task.id === taskId && task.version === version)
        .map(({ name: task, version: revision }) => ({ task, revision, ...grant })),
    ),
  };
}

/** What a run is asked to do, as an envelope has it. */
export type SavedEnvelope = Pick<EnvelopeBody, "task" | "input" | "test" | "limits">;

/**
 * Read the argument of a run as the envelope that it stands in for. `given` is what `readCase` answers for the run. It
 * reads nothing and looks at no task, so it also says what a run was asked whose tasks cannot be read any more. A saved
 * input has its members in the order of its text, which is always the same.
 */
export function savedEnvelope(body: SavedRunBody, given: ProvenCase | null): SavedEnvelope {
  const { selectors, limits } = body;
  const input = body.input ?? (given && parsed(given.written.inputText));
  const root = selectors.tasks.find(({ id }) => id === selectors.root);
  if (!root || !input) {
    throw new RunRefusal("selection_mismatch", root ? "basis" : "root");
  }
  const test = testRules(body, given);
  return { task: root.name, input, limits, ...(test && { test }) };
}
