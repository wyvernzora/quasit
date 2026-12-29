import { DBOS, type EnqueueWorkflowOptions, Error as LibraryError, type WorkflowStatus } from "@dbos-inc/dbos-sdk";

import {
  defaults,
  launchLibrary,
  type LibraryOptions,
  type LibrarySettings,
  runQueue,
  shutDownLibrary,
} from "./library.js";
import { hostRuns, type RunBody, runWorkflowName } from "./workflow.js";

/** Kept with a run where they can be read and filtered without its input or result. */
export type RunAttributes = Readonly<Record<string, string | number | boolean>>;

export interface RunStart {
  /** Allocated by the caller, so that a start whose outcome is unknown can be repeated. */
  readonly id: string;
  readonly input: string;
  /** Counted from when the run is first taken off the queue, across restarts and time the server is down. */
  readonly timeoutMs: number;
  readonly attributes: RunAttributes;
}

/** What is known of a run without reading its input or result. */
export interface RunRecord {
  readonly id: string;
  readonly epoch: string | undefined;
  readonly status: string;
  /** How often the run was taken off the queue, the first time included. */
  readonly attempts: number;
  readonly attributes: RunAttributes;
}

export interface RunFilter {
  readonly id?: string;
  /** Runs that have all of these. */
  readonly attributes?: RunAttributes;
}

export interface DurableRuns {
  /** Let runs begin. Those taken off the queue earlier have waited for this. */
  ready(): void;
  /** Resolves once the run is committed. An ID in use is `existing`: its run is left as it is, whatever the input. */
  start(run: RunStart): Promise<"started" | "existing">;
  /** Waits for the run to end, and for an unknown ID until one is started under it. Rejects if the run failed. */
  result(id: string): Promise<string>;
  list(filter: RunFilter): Promise<RunRecord[]>;
  /** The unfinished runs of other epochs, which this process does not execute. */
  listOtherEpochs(): Promise<RunRecord[]>;
  /**
   * Refuse starts, results and lists, take no more runs off the queue and wait up to `graceMs` for those that have begun.
   * One that is still running then stays pending for the next launch. Every call returns the first one's promise.
   */
  close(graceMs: number): Promise<void>;
}

/** The library keeps its runtime in globals, so a process has one. */
let isOpen = false;

/** Launch the library on the database, which gets its tables if it has none. No run begins before `ready()`. */
export async function openDurableRuns(options: LibraryOptions & { readonly body: RunBody }): Promise<DurableRuns> {
  if (isOpen) {
    throw new Error("This process already has durable runs open");
  }
  const { body, ...given } = options;
  const settings: LibrarySettings = { ...defaults, ...given };
  if (settings.epoch === "") {
    // The library would take DBOS__APPVERSION for it.
    throw new Error("The epoch of durable runs is empty");
  }
  isOpen = true;
  const hosting = hostRuns(body);
  try {
    await launchLibrary(settings);
  } catch (error) {
    isOpen = false;
    throw error;
  }
  return durableRuns(settings, hosting);
}

function durableRuns({ epoch, pollingIntervalMs }: LibrarySettings, hosting: ReturnType<typeof hostRuns>): DurableRuns {
  let isReady = false;
  let closing: Promise<void> | undefined;
  // The library is the process's, so a later launch would answer for this one.
  const refuseClosed = () => {
    if (closing) {
      throw new Error("The durable runs are closed");
    }
  };
  return {
    ready() {
      isReady = true;
      hosting.letRunsBegin();
    },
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
      return listRuns(filter);
    },
    async listOtherEpochs() {
      refuseClosed();
      return listOtherEpochs(epoch);
    },
    close(graceMs) {
      hosting.letNoMoreBegin();
      // Before `ready()` nothing has begun, and what waits for it would wait out the grace.
      closing ??= shutDownLibrary(isReady ? graceMs : 0).then(() => {
        isOpen = false;
      });
      return closing;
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

async function listRuns({ id, attributes }: RunFilter) {
  const runs = await DBOS.listWorkflows({
    ...metadataOfRuns,
    ...(id !== undefined && { workflowIDs: [id] }),
    ...(attributes && { attributes }),
  });
  return runs.map(runRecord);
}

async function listOtherEpochs(epoch: string) {
  const unfinished = await DBOS.listWorkflows({ ...metadataOfRuns, status: ["ENQUEUED", "PENDING"] });
  return unfinished.filter(run => run.applicationVersion !== epoch).map(runRecord);
}

const metadataOfRuns = { workflowName: runWorkflowName, loadInput: false, loadOutput: false };

function runRecord(run: WorkflowStatus): RunRecord {
  return {
    id: run.workflowID,
    epoch: run.applicationVersion,
    status: run.status,
    attempts: run.recoveryAttempts ?? 0,
    // Only `start` writes them.
    attributes: (run.attributes ?? {}) as RunAttributes,
  };
}
