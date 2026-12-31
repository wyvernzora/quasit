import { DraftFeed } from "./draft/feed.js";
import { type CheckExecution, SavedCheckQueue } from "./queue.js";
import { CheckRunner, type RunnerOptions, type RunResult } from "./run/runner.js";
import { SelectionChecks } from "./selection/checks.js";

/** The most different tests and reviews that may wait for their turn. */
const explicitLimit = 8;

export interface SavedCheckOptions extends RunnerOptions {
  /** Hears once of whatever kept a check from being made. It must not throw. */
  readonly onFailure: (cause: unknown) => void;
}

/** The checks of one server, all of which go through one queue. */
export function savedChecks(options: SavedCheckOptions) {
  const runner = new CheckRunner(options);
  const worker = async (execution: CheckExecution) => {
    try {
      return await runner.run(execution);
    } catch (error) {
      // Here and not where it is waited for, since one check can have many who wait or none.
      options.onFailure(error);
      throw error;
    }
  };
  const queue = new SavedCheckQueue<RunResult>({ explicitLimit, worker });
  return { draft: new DraftFeed({ ...options, queue }), selections: new SelectionChecks({ ...options, queue }) };
}
