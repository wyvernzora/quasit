import type { TaskTypes } from "./declarations.js";
import type { TypeProblem } from "./type-check.js";

/** One TypeScript task to check: the text of its `task.ts` and the contracts its types come from. */
export interface CheckTask extends TaskTypes {
  readonly source: string;
}

/** What a check found for one task, in the order of the job. */
export interface CheckedTask {
  /** The text of its `types.d.ts`, or undefined when its own schemas could not be converted. */
  readonly declarations?: string;
  /** The aliases of the bindings whose schemas could not be converted, typed as unknown. */
  readonly untyped: readonly string[];
  readonly problems: readonly TypeProblem[];
}
