import type { TaskTypes } from "./declarations/generate.js";
import type { ToolReference } from "./references/facts.js";
import type { TypeProblem } from "./program.js";

export interface CheckTask extends TaskTypes {
  readonly source: string;
  /**
   * Check it as if there were no other task: neither sees what the other declares for all, or can name its files. A
   * problem that TypeScript finds in none of its files counts as the task's too.
   */
  readonly isolated?: true;
}

/** What a check found for one task, in the order of the job. */
export interface CheckedTask {
  /** The text of its `types.d.ts`, or undefined when its own schemas could not be converted. */
  readonly declarations?: string;
  /** The aliases of the bindings whose schemas could not be converted, typed as unknown. */
  readonly untyped: readonly string[];
  readonly problems: readonly TypeProblem[];
  /** Every place its `task.ts` names one of its tools, in order; none when it was not type-checked. */
  readonly references: readonly ToolReference[];
}
