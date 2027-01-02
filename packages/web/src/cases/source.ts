import type { SavedCase } from "@quasit/api/internal";

import { targetKey } from "../draft/task-values.js";
import type { RunSource } from "../task/test-panel/recorded.js";

const objectOf = (text = "{}") => JSON.parse(text) as Readonly<Record<string, unknown>>;

/** What the test panel takes from a case of which no text is broken: its input, and its answers each for its target. */
export function caseSource({ name, inputText, fixtures }: SavedCase): RunSource {
  const recorded = [...Map.groupBy(fixtures, ({ link }) => targetKey(link))].map(([id, answers]) => ({
    ...{ id, name: answers[0]?.link.spelling ?? "", unanswered: 0 },
    answers: answers.map(({ kind, inputText: given, outputText }) => ({
      ...(kind === "recorded" && { input: objectOf(given) }),
      output: objectOf(outputText),
    })),
  }));
  return { name: "case " + name, isPinned: true, input: objectOf(inputText), recorded };
}
