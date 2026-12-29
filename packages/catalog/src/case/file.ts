export type JsonObject = Record<string, unknown>;

/** A case name, which cannot leave its `cases/` directory. */
export const caseName = /^[a-z0-9][a-z0-9_-]*$/;

/** Whether a file in a task's `cases/` is a case file by its name, `<name>.json`. */
export const isCaseFile = (file: string) => file.endsWith(".json") && caseName.test(file.slice(0, -".json".length));

/** One answer of a test run: a recorded call when it has an `input`, otherwise the fixed answer for any input. */
export interface CaseAnswer {
  readonly input?: JsonObject;
  readonly output: JsonObject;
}

/** A saved case of a task: the input of a test run, what the run makes live and answers, and the output it expects. */
export interface Case {
  /** What people call it. Its file name, not this, identifies it. */
  readonly name?: string;
  readonly input: JsonObject;
  readonly live: readonly string[];
  readonly answers: Readonly<Record<string, readonly CaseAnswer[]>>;
  readonly expect?: JsonObject;
}

/**
 * The text of a case file: indented JSON with a trailing newline, the members in the order of the format and an empty
 * `live` or `answers` left out, so a saved case diffs well. Every object inside keeps the order of its members, since a
 * task may read them in that order.
 */
export function caseText({ name, input, live, answers, expect }: Case) {
  const ordered = {
    ...(name !== undefined && { name }),
    input,
    ...(live.length > 0 && { live }),
    ...(Object.keys(answers).length > 0 && { answers }),
    ...(expect !== undefined && { expect }),
  };
  return JSON.stringify(ordered, null, 2) + "\n";
}
