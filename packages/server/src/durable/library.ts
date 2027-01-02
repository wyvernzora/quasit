import { AsyncLocalStorage } from "node:async_hooks";

import { ConfiguredInstance, DBOS, type DBOSConfig, Error as LibraryError } from "@dbos-inc/dbos-sdk";
import { assertStillOwnsWorkflow } from "@dbos-inc/dbos-sdk/datasource";
import { DBOSExecutor } from "@dbos-inc/dbos-sdk/internal/dbos-executor";
import { DBOSJSON, deserializeValue, reviveResError } from "@dbos-inc/dbos-sdk/internal/serialization";
import { globalParams } from "@dbos-inc/dbos-sdk/internal/utils";

import { type LibraryLog, libraryLogger } from "./library-log.js";

/**
 * What an unfinished run can be replayed by. Only a process of the epoch a run was started in executes it, so change
 * this when a change to the engine would replay one differently.
 */
export const engineEpoch = "engine-13";

/** Recovery takes over the runs of the executor of the same name, so it stays the same across restarts. */
const executorName = "quasit-server";

/** The library scopes runs, queues and versions by this name. */
export const applicationName = "quasit";

/** The queue every run starts on. */
export const runQueue = "runs";

/** Where a run lies while it waits. No launch registers this queue or listens to it, so nothing takes the run off. */
export const waitingQueue = "waiting-runs";

/** The queue of the tests of saved tasks, so that neither they nor the live runs wait for the others. */
export const testQueue = "test-runs";

export interface LibraryOptions {
  /** The database, with its host, user and name in the URL. */
  readonly url: string;
  /** The epoch to run as. Defaults to `engineEpoch`; anything else is for tests of a change of epoch. */
  readonly epoch?: string;
  /** The queues whose runs are executed. Defaults to `runQueue` alone. */
  readonly queues?: readonly string[];
  /** How many runs of each queue execute at once. */
  readonly concurrency?: number;
  /** How often the queue is looked at, and how often a wait for a result. */
  readonly pollingIntervalMs?: number;
  /** The most database sessions the library holds. It keeps one for notifications and one for background jobs. */
  readonly sessions?: number;
  /** How long a query that lists runs or steps may take before the library gives it up. */
  readonly queryTimeoutMs?: number;
}

export const defaults = {
  epoch: engineEpoch,
  queues: [runQueue],
  concurrency: 10,
  pollingIntervalMs: 250,
  sessions: 10,
  queryTimeoutMs: 30_000,
} as const;

export type LibrarySettings = Required<LibraryOptions>;

/** Local execution only: no Conductor key, enterprise feature or export is configured. */
export function libraryConfig(
  { url, epoch, queues, sessions, queryTimeoutMs }: Omit<LibrarySettings, "concurrency">,
  log?: LibraryLog,
) {
  return {
    name: applicationName,
    applicationVersion: epoch,
    executorID: executorName,
    systemDatabaseUrl: url,
    systemDatabasePoolSize: sessions,
    observabilityQueryTimeoutMs: queryTimeoutMs,
    // Without it the library also takes the runs of every other queue that an earlier launch has stored.
    listenQueues: [...queues],
    maxConcurrentQueueDispatches: 1,
    enableOTLP: false,
    logger: libraryLogger(log),
  } satisfies DBOSConfig;
}

/** Launch the library, which begins recovery and dispatch before this returns. What a failed launch opened is closed. */
export async function launchLibrary(settings: LibrarySettings, log?: LibraryLog) {
  DBOS.setConfig(libraryConfig(settings, log));
  runQueueSetup.settings = settings;
  try {
    await DBOS.launch();
  } catch (error) {
    // Why the launch failed is what is worth reading, also when the shutdown then fails.
    await shutDownLibrary().catch(() => undefined);
    throw error;
  }
}

/** The context of no run. The library refuses to stop its receivers in that of one. */
const outsideRuns = AsyncLocalStorage.snapshot();

/** Take no more runs off the queue. Those that were taken go on. A shutdown does this too, also when this has failed. */
export const stopReceivers = () => outsideRuns(() => DBOS.deactivateEventReceivers());

/**
 * Stop dispatch, then let go of the database. Nothing is cancelled. No grace is given, since the library would also
 * wait for the runs that stay pending.
 */
export const shutDownLibrary = () => DBOS.shutdown();

/** Rejects, as a step would, if the run is cancelled. The library's public ways to ask record a step in the run. */
export async function refuseCancelled(id: string) {
  await checked(async () => DBOSExecutor.globalInstance?.systemDatabase.checkIfCanceled(id));
}

/** How often it is looked whether the library has let go of an execution, of which it tells nobody. */
const releasePollMs = 20;

/**
 * What tells when the library is done with the execution of the run that calls: once it has stored how that ended or
 * failed to, or has let go of it since another execution owns the outcome, for which it can then wait for ever. That is
 * never while the run still executes, so the run itself must not wait for it.
 *
 * Call this before the run awaits anything. The library has then just added the execution as the last one of its run,
 * and nothing else tells it from another execution. It gives the execution its promise only once the run first waits.
 */
export function executionEnd(id: string) {
  const running = DBOSExecutor.globalInstance?.systemDatabase.runningWorkflowMap;
  const execution = running?.get(id)?.at(-1);
  if (!running || !execution) {
    throw new OutsideRunError("The library does not know of this execution of the run");
  }
  const isReleased = () => !running.get(id)?.includes(execution);
  return async () => {
    const released = Promise.withResolvers<undefined>();
    const timer = setInterval(() => {
      if (isReleased()) {
        released.resolve(undefined);
      }
    }, releasePollMs).unref();
    if (!isReleased()) {
      await Promise.race([execution.promise, released.promise]);
    }
    clearInterval(timer);
  };
}

/** The library would do the step's work and record nothing, record it in another run, or not know whose run to check. */
export class OutsideRunError extends Error {
  override name = "OutsideRunError";
}

/**
 * Rejects, as a step would, if another execution has taken the run over since this one took it. For the run itself,
 * between its steps.
 */
export async function refuseLost(id: string) {
  if (!DBOS.isInWorkflow() || DBOS.workflowID !== id) {
    throw new OutsideRunError("Only the run itself can check its owner between its steps");
  }
  await refuseOtherOwner(id);
}

/** As `refuseLost`, for a step of the run. */
export async function refuseLostInStep(id: string) {
  if (!DBOS.isInStep() || DBOS.workflowID !== id) {
    throw new OutsideRunError("Only a step of the run can check its owner");
  }
  await refuseOtherOwner(id);
}

/** The library knows this execution by the context that calls, and passes any other without a look. */
const refuseOtherOwner = (id: string) => checked(() => assertStillOwnsWorkflow(id));

/**
 * The library's own errors that stop a run come out as they are. All else comes out as the cause of one error without
 * a code, which would end the run as if its task had failed.
 */
async function checked(check: () => Promise<unknown>) {
  try {
    await check();
  } catch (error) {
    throw stopsRun(error) ? error : new Error("The run could not be checked", { cause: error });
  }
}

/** Whether the library threw it to stop a run that was cancelled or that another execution owns now. It is no outcome. */
export const stopsRun = (error: unknown) =>
  error instanceof LibraryError.DBOSWorkflowCancelledError || error instanceof LibraryError.DBOSWorkflowConflictError;

/** Whether a query that lists runs or steps took longer than the launch's `queryTimeoutMs`, or was cancelled in the database. */
export const isQueryTimeout = (error: unknown) => error instanceof LibraryError.DBOSQueryTimeoutError;

/** What the library keeps of a step: what it answered or what it threw, as text in the format named beside it. */
export interface StoredOperation {
  readonly workflow_uuid: string;
  readonly function_id: number;
  readonly function_name?: string | null;
  readonly output: string | null;
  readonly error: string | null;
  readonly serialization: string | null;
  readonly child_workflow_id: string | null;
  readonly application_name?: string | null;
}

/** So many steps of the run after the first `offset`, in the order of their numbers. It records no step. */
export const storedOperations = (id: string, limit: number, offset: number): Promise<StoredOperation[]> =>
  launchedDatabase().getAllOperationResults(id, limit, offset, true);

/** What a step answered, from the text and the format that the library stored. No launch sets another serializer. */
export const readStoredValue = (text: string | null, format: string | null) => deserializeValue(text, format, DBOSJSON);

/** As `readStoredValue`, what a step threw. */
export const readStoredError = (text: string | null, format: string | null) => reviveResError(text, format, DBOSJSON);

/** The library's own access to its database, for what has no public way. */
export function launchedDatabase() {
  const database = DBOSExecutor.globalInstance?.systemDatabase;
  if (!database) {
    throw new Error("The library is not launched");
  }
  return database;
}

/**
 * The library reads DBOS__CLOUD and DBOS__APPID when it is loaded, and no option of a launch overrides them. Its logger,
 * also used without a launch, exports telemetry if the first is set.
 */
export function ignoreCloudEnvironment() {
  globalParams.dbosCloud = false;
  globalParams.enableOTLP = false;
  globalParams.appID = "";
}

/**
 * The library initializes such instances after it has created its tables and before it takes a run off a queue. Set up
 * any later, the queue would first be run with the settings of the launch before.
 */
class RunQueueSetup extends ConfiguredInstance {
  /** Set before each launch. */
  settings!: LibrarySettings;

  override async initialize() {
    for (const queue of this.settings.queues) {
      await DBOS.registerQueue(queue, {
        // A limit on the whole queue also counts the pending runs of other epochs, which would hold their places for good.
        workerConcurrency: this.settings.concurrency,
        minPollingIntervalMs: this.settings.pollingIntervalMs,
        // By default only the newest epoch may change the stored queue, so one that was rolled back to could not.
        onConflict: "always_update",
      });
    }
  }
}

const runQueueSetup = new RunQueueSetup(runQueue);
