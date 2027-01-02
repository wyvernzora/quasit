import type { SavedCase } from "@quasit/api/internal";

import { jsonObject } from "../task/test-panel/json-object.js";
import { brief } from "../trace/call-facts.js";

/** What the page calls a field of a case, and which of its answers it is. */
export function fieldName(field = "", fixture?: number) {
  const names: Readonly<Record<string, string>> = { inputText: "Input", expectedOutputText: "Expected output" };
  return fixture === undefined ? (names[field] ?? "Case") : "Answer " + String(fixture + 1);
}

/** Why the texts of a case make no test, if one of them is no JSON object. */
export function brokenText({ inputText, expectedOutputText, fixtures }: SavedCase): string | undefined {
  const texts = [
    [fieldName("inputText"), inputText],
    [fieldName("expectedOutputText"), expectedOutputText],
    ...fixtures.flatMap((fixture, index) => [
      [fieldName("fixtures", index), fixture.kind === "recorded" ? fixture.inputText : undefined],
      [fieldName("fixtures", index), fixture.outputText],
    ]),
  ] as const;
  const faults = texts.flatMap(([name = "", text]) => {
    const read = jsonObject(text ?? "{}");
    return "error" in read ? [name + ": " + read.error] : [];
  });
  return faults[0];
}

/** What a case expects, in brief. Without an output it holds for any run that succeeds. */
export function expectsText({ expectedOutputText }: SavedCase) {
  const read = jsonObject(expectedOutputText ?? "{}");
  return expectedOutputText === null || "error" in read ? "Any output" : brief(read.value);
}
