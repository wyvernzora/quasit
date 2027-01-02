import type { SavedCase } from "@quasit/api/internal";

import { targetKey } from "../draft/task-values.js";
import { type Linked, targetName } from "../tasks/saved.js";
import type { RunSource } from "../task/test-panel/recorded.js";

const objectOf = (text = "{}") => JSON.parse(text) as Readonly<Record<string, unknown>>;

/** What the test panel takes from a case of which no text is broken: its input, and its answers each for its target. */
export function caseSource({ name, inputText, fixtures }: SavedCase, linked: Linked): RunSource {
  const recorded = [...Map.groupBy(fixtures, ({ target }) => targetKey(target))].map(([id, answers]) => ({
    ...{ id, name: answers[0] ? targetName(answers[0].target, linked) : "", unanswered: 0 },
    answers: answers.map(answer => ({
      ...(answer.kind === "recorded" && { input: objectOf(answer.inputText) }),
      output: objectOf(answer.outputText),
    })),
  }));
  return { name: "case " + name, isPinned: true, input: objectOf(inputText), recorded };
}
