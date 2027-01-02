import { expect, test } from "vitest";

import type { SavedCase } from "@quasit/api/internal";

import { brokenText } from "../../src/cases/texts.js";
import { savedCase } from "../support/saved-draft.js";

const answerOf = (name: string, outputText = "{}"): SavedCase["fixtures"][number] => ({
  kind: "mock",
  link: { spelling: name, target: { kind: "task", id: "id of " + name } },
  outputText,
});

test.each<[Partial<SavedCase>, string | undefined]>([
  [{ expectedOutputText: null, fixtures: [answerOf("rank")] }, undefined],
  [{ inputText: "[1]" }, "Input: Must be a JSON object."],
  [{ expectedOutputText: "1" }, "Expected output: Must be a JSON object."],
  [{ fixtures: [answerOf("rank"), answerOf("rank", "null")] }, "Answer 2: Must be a JSON object."],
])("a case says which of its texts is broken: %#", (given, fault) => {
  expect(brokenText(savedCase(given))).toBe(fault);
});
