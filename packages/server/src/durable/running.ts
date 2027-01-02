import { DBOS, type EnqueueWorkflowOptions, Error as LibraryError } from "@dbos-inc/dbos-sdk";

import type { CancellationIntent } from "../store/cancellation/store.js";
import type { Queryable } from "../store/queryable.js";
import type { LogEntry } from "../server/log-sink.js";

import type { RunAttempts } from "./cancellation/attempts.js";
import { keepReconciling } from "./cancellation/pending.js";
import { closeOnce, endWork } from "./closing.js";
import { launchedDatabase, launchLibrary, runQueue, shutDownLibrary, stopReceivers } from "./library.js";
import type { Occupying } from "./occupying.js";
import { cancelRun, listOtherEpochs, listRuns } from "./records.js";
import type { DurableRuns, RunsSettings, RunStart } from "./runs.js";
import { clearLaunch, onProbation } from "./start-up/launches.js";
import { hostRuns, type RunBody, runWorkflowName } from "./workflow.js";

interface Launching {
  readonly settings: RunsSettings;
  readonly body: RunBody;
  readonly log: (entry: LogEntry) => void;
  readonly occupying?: Occupying;
  /** The number the launch is marked under. */
  readonly launch: string;
  /** Called once the process may open durable runs again: the library is shut down and nothing is under way. */
  readonly release: () => void;
}

export async function launchRuns(launching: Launching): Promise<DurableRuns> {
  const { body, log, occupying, settings } = launching;
  const hosting = hostRuns(body, () => releasing?.look());
  await launchLibrary(settings, log);
  const releasing = occupying?.keepReleasing({ isUnderWay: hosting.attempts.isUnderWay, log });
  try {
    return hostedRuns(launching, hosting, releasing);
  } catch (error) {
    await releasing?.stop();
    // Why the opening failed is what is worth reading, also when the shutdown then fails.
    await shutDownLibrary().catch(() => undefined);
    throw error;
  }
}

/**
 * Decide the requests to cancel runs until the function returned is called. Each decision stops what the run is still
 * doing, and not before: a task that failed by that could otherwise end the run first.
 */
function decideRequests(
  { closeGate, decide, isUnderWay }: RunAttempts,
  { log, occupying }: Launching,
  look?: () => void,
) {
  const library = launchedDatabase();
  const holdForCancel = async (session: Queryable, runId: string) => {
    const drain = await occupying?.holdForCancel(session, runId);
    // What is not under way any more is given back at once.
    return isUnderWay(runId) ? drain : undefined;
  };
  const onDecided = (intent: CancellationIntent) => {
    decide(intent);
    look?.();
  };
  const host = { sessions: library.pool, library, closeGate, holdForCancel };
  return keepReconciling({ host, log, onDecided });
}

function hostedRuns(
  launching: Launching,
  hosting: ReturnType<typeof hostRuns>,
  releasing: ReturnType<Occupying["keepReleasing"]> | undefined,
): DurableRuns {
  const { settings, launch, log, release } = launching;
  const clear = () => clearLaunch(settings, launch, log);
  const endProbation = onProbation(settings.clock, clear);
  // Before any run may begin.
  const stopDeciding = decideRequests(hosting.attempts, launching, releasing?.look);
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
      await Promise.all([decided, releasing?.stop()]);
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
