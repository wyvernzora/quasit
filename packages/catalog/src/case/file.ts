export type JsonObject = Record<string, unknown>;

/** A case name, which cannot leave its `cases/` directory. */
const caseName = /^[a-z0-9][a-z0-9_-]*$/;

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
