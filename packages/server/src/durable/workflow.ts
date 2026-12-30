import { DBOS } from "@dbos-inc/dbos-sdk";

import { refuseCancelled, stopsRun } from "./library.js";
import { safeFailure } from "./safe-failure.js";

/**
 * What a run does with its input. It may call the library's steps, and is called again when the run is recovered.
 * `closing` aborts when the runs begin to close.
 */
export type RunBody = (id: string, input: string, closing: AbortSignal) => Promise<string>;

/** The library finds the workflow of a stored run by this name. */
export const runWorkflowName = "run";

/**
 * How often a run may be taken up again before the library gives it up. Each launch that takes it off the queue counts,
 * also one that closes before the run begins.
 */
export const maxRecoveryAttempts = 100;

/** What the launch does with a run the library hands it. Set before each launch; a run keeps the one it began under. */
let execute: (id: string, input: string) => Promise<string>;

/** Never settles, so that the run is still pending when the process ends and the next launch takes it up. */
export const stayPending = () => new Promise<never>(() => undefined);

/** Give the workflow its body, before a launch, and return what lets runs begin and what lets no more begin. */
export function hostRuns(body: RunBody) {
  const { promise: ready, resolve } = Promise.withResolvers<undefined>();
  const closing = new AbortController();
  const { signal } = closing;
  execute = async (id, input) => {
    await ready;
    if (!signal.aborted) {
      await refuseCancelled(id).catch((error: unknown) => {
        if (stopsRun(error)) {
          throw error;
        }
        // The library stores and logs any other error that a workflow throws, its cause too. A close may have made it.
        if (!signal.aborted) {
          throw safeFailure(error);
        }
      });
    }
    // Also a close that began while that was asked.
    if (signal.aborted) {
      await stayPending();
    }
    return body(id, input, signal);
  };
  return {
    letRunsBegin: () => {
      resolve(undefined);
    },
    letNoMoreBegin: () => {
      closing.abort();
    },
  };
}

/** The one workflow every run executes. It is registered when this file is loaded, so before any launch. */
DBOS.registerWorkflow(async (input: string) => execute(String(DBOS.workflowID), input), {
  name: runWorkflowName,
  maxRecoveryAttempts,
});
