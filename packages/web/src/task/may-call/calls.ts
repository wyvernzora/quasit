import type { CheckAnswer } from "@quasit/api";

import type { TaskEntry } from "../../tasks/entries.js";

/** What a check found of a task's grants, by alias: the line of the first call of each called, and those never called. */
export interface CallsFound {
  readonly lines: ReadonlyMap<string, number>;
  readonly never: ReadonlySet<string>;
}

/** What is known of a task's calls: what a check of exactly the text shown found, nothing, or that it is being read. */
export type Calls = CallsFound | "reading";

const nothingKnown: CallsFound = { lines: new Map(), never: new Set() };

function callsFound({ references, unreferenced }: CheckAnswer, path: string): CallsFound {
  const calls = references.filter(({ file }) => file === path + "/task.ts");
  return {
    // The check sorts them by place, and a map keeps the last it is given.
    lines: new Map(calls.toReversed().map(({ alias, line }) => [alias, line])),
    never: new Set(unreferenced.filter(({ file }) => file === path + "/task.yaml").map(({ alias }) => alias)),
  };
}

/** The directory of a task whose code a check reads for its calls: a TypeScript task's whose files are listed. */
export const checkedPath = ({ driver, path }: TaskEntry) => (driver === "typescript" ? path : undefined);

interface Check {
  readonly data?: CheckAnswer;
  readonly error?: string;
  readonly current: boolean;
}

/** What is known of the calls of `task`: nothing without code to check, or once the check failed. */
export function callsOf(task: TaskEntry, { data, error, current }: Check): Calls {
  const path = checkedPath(task);
  if (path === undefined || error !== undefined) {
    return nothingKnown;
  }
  return current && data ? callsFound(data, path) : "reading";
}
