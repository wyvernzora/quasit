import type { CaseText, FixtureText, TaskText } from "./request.js";

/** A text of a task that its author writes, by the name that a request gives it. */
export type AuthoredField = Exclude<keyof TaskText, "driver">;

const maxText = 1_048_576;
/** The most bytes of UTF-8 in a text that people read, such as a description or the message of a publication. */
export const maxShortText = 65_536;

/** The most bytes of UTF-8 in each text of a task. A larger one can only come of a replacement or of a short field. */
export const taskTextBytes: Readonly<Record<AuthoredField, number>> = {
  description: maxShortText,
  inputSchemaText: maxText,
  outputSchemaText: maxText,
  limitsText: maxShortText,
  options: maxText,
  source: maxText,
};

/** In the order in which their faults are told. */
export const authoredFields = Object.keys(taskTextBytes) as readonly AuthoredField[];

/** The first text of a task that is larger than any that is saved, or than `most`. */
export const oversizedField = (task: TaskText, most = Infinity) =>
  authoredFields.find(field => Buffer.byteLength(task[field]) > Math.min(most, taskTextBytes[field]));

/** The texts of a case beside those of its fixtures, in the order in which their faults are told. */
export const caseTextFields = ["inputText", "expectedOutputText"] as const satisfies readonly (keyof CaseText)[];

export type CaseField = (typeof caseTextFields)[number] | "fixtures";

interface CaseTexts extends CaseText {
  readonly fixtures: readonly FixtureText[];
}

const bytesIn = (texts: readonly string[]) => texts.reduce((sum, text) => sum + Buffer.byteLength(text), 0);

const textsOf = (fixture: FixtureText) =>
  fixture.kind === "recorded" ? [fixture.inputText, fixture.outputText] : [fixture.outputText];

/** The field with which the texts of a case together come to more than one text may have. */
export function oversizedCaseField({ inputText, expectedOutputText, fixtures }: CaseTexts): CaseField | undefined {
  const input = bytesIn([inputText]);
  if (input > maxText) {
    return "inputText";
  }
  const compared = input + bytesIn([expectedOutputText ?? ""]);
  if (compared > maxText) {
    return "expectedOutputText";
  }
  return compared + bytesIn(fixtures.flatMap(textsOf)) > maxText ? "fixtures" : undefined;
}
