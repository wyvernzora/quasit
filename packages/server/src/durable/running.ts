import { setTimeout as sleep } from "node:timers/promises";

import { DBOS, type EnqueueWorkflowOptions, Error as LibraryError } from "@dbos-inc/dbos-sdk";

import { closeOnce } from "./closing.js";
import { launchLibrary, runQueue, shutDownLibrary, stopReceivers, timedGraceMs } from "./library.js";
import { cancelRun, listOtherEpochs, listRuns } from "./records.js";
import type { DurableRuns, RunsSettings, RunStart } from "./runs.js";
import { clearLaunch, onProbation } from "./start-up/launches.js";
import { hostRuns, type RunBody, runWorkflowName } from "./workflow.js";

interface Launching {
  readonly settings: RunsSettings;
  readonly body: RunBody;
  /** The number the launch is marked under. */
  readonly launch: string;
  /** Called once the process may open durable runs again: the library is shut down and nothing is under way. */
  readonly release: () => void;
}

export async function launchRuns(launching: Launching): Promise<DurableRuns> {
  const hosting = hostRuns(launching.body);
  await launchLibrary(launching.settings);
  try {
    return hostedRuns(launching, hosting);
  } catch (error) {
    // Why the opening failed is what is worth reading, also when the shutdown then fails.
    await shutDownLibrary(0).catch(() => undefined);
    throw error;
  }
}

function hostedRuns({ settings, launch, release }: Launching, hosting: ReturnType<typeof hostRuns>): DurableRuns {
  const clear = () => clearLaunch(settings, launch);
  const endProbation = onProbation(settings.clock, clear);
  const closing = closeOnce(async graceMs => {
    hosting.letNoMoreBegin();
    endProbation();
    stopReceivers().catch(() => undefined);
    const stopped = hosting.underWay.stopped();
    await Promise.race([stopped, sleep(timedGraceMs(graceMs), undefined, { ref: false })]);
    // The library itself would also wait for the runs that stay pending.
    await shutDownLibrary(0);
    // What goes on after the grace still acts on the process's one library.
    void stopped.then(release);
    await clear();
  });
  return {
    ...launchedRuns(settings, closing.refuseClosed),
    ready() {
      hosting.letRunsBegin();
    },
    close: closing.close,
  };
}

function launchedRuns(
  { epoch, pollingIntervalMs }: RunsSettings,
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
