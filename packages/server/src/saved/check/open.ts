import { PreparationCoordinator } from "../prepare/attempt/coordinator.js";
import type { TaskPreparer } from "../prepare/worker/preparer.js";

import { SavedChecker } from "./checker.js";
import { DraftFeed } from "./draft/feed.js";
import { type CheckExecution, SavedCheckQueue } from "./queue.js";
import type { ContractSource } from "./read/contracts.js";
import { CheckRunner, type RunnerOptions, type RunResult } from "./run/runner.js";
import { SelectionChecks } from "./selection/checks.js";

/** The most different tests and reviews that may wait for their turn. */
const explicitLimit = 8;

export interface SavedCheckOptions extends RunnerOptions {
  /** Hears once of whatever kept a check from being made. It must not throw. */
  readonly onFailure: (cause: unknown) => void;
}

/**
 * The checks of one server, all of which go through one queue.
 *
 * `close` comes first when the server ends: no check is started after it, neither of a save nor of a selection. Then
 * close the preparer, which ends the check that runs, and wait for what `close` gave. That resolves once the check has
 * stored its result or given up its claim. The stores come last, since a claim that stays keeps the next server from
 * the same check until it runs out.
 */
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
  const draft = new DraftFeed({ ...options, queue });
  const selections = new SelectionChecks({ ...options, queue });
  const close = () => {
    draft.close();
    return queue.close();
  };
  return { draft, selections, close };
}

export interface OpenedCheckOptions extends Omit<SavedCheckOptions, "preparation" | "checker"> {
  /** The one of the server, which whoever opened it closes. */
  readonly tasks: Pick<TaskPreparer, "prepare" | "check">;
  readonly contracts: ContractSource;
}

/**
 * Open the checks of a server that holds the lock, and look for what an earlier one left to check. `draft.wake` is the
 * `onSaved` of its saves.
 */
export function openSavedChecks({ tasks, contracts, ...options }: OpenedCheckOptions) {
  const { decide, reads } = options;
  const checks = savedChecks({
    ...options,
    preparation: new PreparationCoordinator({ decide, reads, prepare: request => tasks.prepare(request) }),
    checker: new SavedChecker({ reads, contracts, check: job => tasks.check(job) }),
  });
  void checks.draft.wake();
  return checks;
}
