import { DBOS } from "@dbos-inc/dbos-sdk";

import { refuseCancelled } from "./library.js";

/** What a run does with its input. It may call the library's steps, and is called again when the run is recovered. */
export type RunBody = (id: string, input: string) => Promise<string>;

/** The library finds the workflow of a stored run by this name. */
export const runWorkflowName = "run";

/**
 * How often a run may be taken up again before the library gives it up. Each launch that takes it off the queue counts,
 * also one that closes before the run begins.
 */
export const maxRecoveryAttempts = 100;

/** What the launch does with a run the library hands it. Set before each launch; a run keeps the one it began under. */
let execute: RunBody;

/** Give the workflow its body, before a launch, and return what lets runs begin and what lets no more begin. */
export function hostRuns(body: RunBody) {
  const { promise: ready, resolve } = Promise.withResolvers<undefined>();
  let isClosing = false;
  execute = async (id, input) => {
    await ready;
    if (!isClosing) {
      await refuseCancelled(id);
    }
    // Also a close that began while that was asked. Such a run waits, and so stays pending.
    if (isClosing) {
      await new Promise(() => undefined);
    }
    return body(id, input);
  };
  return {
    letRunsBegin: () => {
      resolve(undefined);
    },
    letNoMoreBegin: () => {
      isClosing = true;
    },
  };
}

/** The one workflow every run executes. It is registered when this file is loaded, so before any launch. */
DBOS.registerWorkflow(async (input: string) => execute(String(DBOS.workflowID), input), {
  name: runWorkflowName,
  maxRecoveryAttempts,
});
