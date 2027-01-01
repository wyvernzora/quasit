import { DBOS, type EnqueueWorkflowOptions, Error as LibraryError } from "@dbos-inc/dbos-sdk";

import type { LogEntry } from "../triggers/run.js";

import type { RunAttempts } from "./cancellation/attempts.js";
import { keepReconciling } from "./cancellation/pending.js";
import { closeOnce, endWork } from "./closing.js";
import { launchedDatabase, launchLibrary, runQueue, shutDownLibrary, stopReceivers } from "./library.js";
import { cancelRun, listOtherEpochs, listRuns } from "./records.js";
import type { DurableRuns, RunsSettings, RunStart } from "./runs.js";
import { clearLaunch, onProbation } from "./start-up/launches.js";
import { hostRuns, type RunBody, runWorkflowName } from "./workflow.js";

interface Launching {
  readonly settings: RunsSettings;
  readonly body: RunBody;
  readonly log: (entry: LogEntry) => void;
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
    await shutDownLibrary().catch(() => undefined);
    throw error;
  }
}

/**
 * Decide the requests to cancel runs until the function returned is called. Each decision stops what the run is still
 * doing, and not before: a task that failed by that could otherwise end the run first.
 */
function decideRequests({ closeGate, decide }: RunAttempts, log: Launching["log"]) {
  const library = launchedDatabase();
  return keepReconciling({ host: { sessions: library.pool, library, closeGate }, log, onDecided: decide });
}

function hostedRuns({ settings, launch, log, release }: Launching, hosting: ReturnType<typeof hostRuns>): DurableRuns {
  const clear = () => clearLaunch(settings, launch);
  const endProbation = onProbation(settings.clock, clear);
  // Before any run may begin.
  const stopDeciding = decideRequests(hosting.attempts, log);
  const closing = closeOnce(async ({ cutoff, end }) => {
    hosting.letNoMoreBegin();
    endProbation();
    // Now, since a supervisor can kill the process within the grace, which says nothing against the launch.
    const cleared = clear();
    cleared.catch(() => undefined);
    stopReceivers().catch(() => undefined);
    await Promise.race([hosting.underWay.stopped(), cutoff]);
    // Not before, since a run that goes on can be asked to be cancelled.
    const decided = stopDeciding();
    const tearDown = async () => {
      await decided;
      await shutDownLibrary();
    };
    const result = await endWork({ underWay: hosting.underWay, end, tearDown, release });
    await cleared.catch(clear);
    return result;
  }, hosting.cutOff);
  return {
    ...launchedRuns(settings, closing.refuseClosed),
    ready() {
      hosting.letRunsBegin();
    },
    isUnderWay: hosting.attempts.isUnderWay,
    close: closing.close,
  };
}

function launchedRuns(
  { epoch, pollingIntervalMs }: RunsSettings,
  refuseClosed: () => void,
): Omit<DurableRuns, "ready" | "isUnderWay" | "close"> {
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
