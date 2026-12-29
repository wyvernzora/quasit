import type { RunAnswer } from "../../../api/client.js";
import { counted } from "../../../draft/words.js";
import type { TestResult } from "../store.js";

/** A test that can be saved as a case: its number and its run. */
export interface SaveableTest {
  readonly n: number;
  readonly answer: RunAnswer;
}

const saveLabel = (numbers: readonly number[]) =>
  numbers.length > 1
    ? "Save tests " + numbers.join(" and ") + " as cases"
    : "Save test " + numbers.join() + " as a case";

/**
 * What the save button offers of the tests compared, or of the only one: those that succeeded, since a case expects
 * an output, or why it is `off` when none did.
 */
export function saveOffer(
  compared: readonly (number | undefined)[],
  tests: readonly TestResult[],
  answers: ReadonlyMap<string, RunAnswer>,
) {
  const shown = [...new Set(compared)].filter(n => n !== undefined);
  const saveable = shown.flatMap((n): SaveableTest[] => {
    const answer = answers.get(tests.find(test => test.n === n)?.runId ?? "");
    return answer?.run.status === "succeeded" ? [{ n, answer }] : [];
  });
  return saveable.length > 0
    ? { saveable, label: saveLabel(saveable.map(({ n }) => n)), off: undefined }
    : { saveable, label: saveLabel(shown), off: "Only a test that succeeded can be saved." };
}

/** The form's line: where it saves, which starts a draft when it holds no changes, and what a case keeps. */
export const saveText = (draftHolds: boolean) =>
  (draftHolds ? "Saves into the draft." : "Saving starts a draft. Published stays as it is.") +
  " Each case keeps its input and the answers its calls got, and expects the result it got.";

/** The toast once the cases are in the draft. */
export const savedText = (count: number) =>
  "Saved " + counted(count, "case") + " to the draft. Publish the draft to keep them.";
