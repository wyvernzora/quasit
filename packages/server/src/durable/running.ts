import { DBOS, type EnqueueWorkflowOptions, Error as LibraryError } from "@dbos-inc/dbos-sdk";

import { closeOnce } from "./closing.js";
import { launchLibrary, type LibrarySettings, runQueue, shutDownLibrary } from "./library.js";
import { cancelRun, listOtherEpochs, listRuns } from "./records.js";
import type { DurableRuns, RunStart } from "./runs.js";
import { hostRuns, type RunBody, runWorkflowName } from "./workflow.js";

interface Launching {
  readonly settings: LibrarySettings;
  readonly body: RunBody;
  /** Called once the process may open durable runs again. */
  readonly release: () => void;
}

export async function launchRuns(launching: Launching): Promise<DurableRuns> {
  const { settings, body } = launching;
  const hosting = hostRuns(body);
  await launchLibrary(settings);
  let isReady = false;
  const closing = closeOnce(async graceMs => {
    hosting.letNoMoreBegin();
    // Before `ready()` nothing has begun, and what waits for it would wait out the grace.
    await shutDownLibrary(isReady ? graceMs : 0);
    launching.release();
  });
  return {
    ...launchedRuns(settings, closing.refuseClosed),
    ready() {
      isReady = true;
      hosting.letRunsBegin();
    },
    close: closing.close,
  };
}

function launchedRuns(
  { epoch, pollingIntervalMs }: LibrarySettings,
  refuseClosed: () => void,
): Omit<DurableRuns, "ready" | "close"> {
  return {
    state: { status: "running" },
    async start(run) {
      refuseClosed();
      return enqueue(run, epoch);
    },
    async result(id) {
      refuseClosed();
      return DBOS.retrieveWorkflow<string>(id).getResult({ pollingIntervalMs });
    },
    async list(filter) {
      refuseClosed();
      return listRuns(DBOS, filter);
    },
    async listOtherEpochs() {
      refuseClosed();
      return listOtherEpochs(DBOS, epoch);
    },
    async cancel(id) {
      refuseClosed();
      return cancelRun(DBOS, id);
    },
  };
}

async function enqueue({ id, input, timeoutMs, attributes }: RunStart, epoch: string) {
  const options: EnqueueWorkflowOptions = {
    workflowName: runWorkflowName,
    workflowID: id,
    workflowIDReusePolicy: "reject",
    queueName: runQueue,
    appVersion: epoch,
    workflowTimeoutMS: timeoutMs,
    attributes,
  };
  try {
    await DBOS.enqueueWorkflowWithOptions(options, input);
    return "started";
  } catch (error) {
    if (LibraryError.isWorkflowIDInUseError(error)) {
      return "existing";
    }
    throw error;
  }
}
