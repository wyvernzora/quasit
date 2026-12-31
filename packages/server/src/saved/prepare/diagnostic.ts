import { TaskRefusal } from "@quasit/core";

export type AuthoredField = "source" | "options";

/** A mistake that the author can correct in the field it names. */
export interface Diagnostic {
  readonly field: AuthoredField;
  readonly message: string;
}

const maxMessage = 512;

/** The task formats throw plain errors, so the text alone tells a refusal of theirs from a failure. */
const refusals: Readonly<Record<AuthoredField, readonly RegExp[]>> = {
  options: [/^Expected .+ at \/(?:model|reasoningEffort)$/],
  source: [
    /^task\.ts:\d+:\d+: /,
    /^task\.ts must be self-contained$/,
    /^task\.ts must default-export a function \(input, \{ tools \}\)$/,
  ],
};

/** The parser that reads the compiled module gives no text of a known form. */
const isParserRefusal = (error: Error) => error instanceof TaskRefusal && error.problem.reason === "invalid_module";

function refusalText(field: AuthoredField, error: Error) {
  if (field === "source" && isParserRefusal(error)) {
    // The position is one in the compiled text, which the author never sees.
    return "task.ts: " + error.message.replace(/ \(\d+:\d+\)$/, "");
  }
  return refusals[field].some(refusal => refusal.test(error.message)) ? error.message : undefined;
}

/** What to tell the author, or nothing when a task format is not known to refuse the field with this error. */
export function diagnosticOf(field: AuthoredField, error: unknown): Diagnostic | undefined {
  const text = error instanceof Error ? refusalText(field, error) : undefined;
  return text === undefined ? undefined : { field, message: text.slice(0, maxMessage).toWellFormed() };
}
