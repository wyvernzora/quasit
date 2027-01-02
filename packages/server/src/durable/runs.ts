import type { LogEntry } from "../server/log-sink.js";

import type { CloseResult } from "./closing.js";
import { heldRuns } from "./held.js";
import { defaults, ignoreCloudEnvironment, type LibraryOptions, type LibrarySettings } from "./library.js";
import type { Occupying } from "./occupying.js";
import type { RunAttributes, RunFilter, RunRecord } from "./records.js";
import { launchRuns } from "./running.js";
import { openDatabase, type RunsDatabase } from "./start-up/database.js";
import {
  type Hold,
  reasonToHold,
  startUpDefaults,
  type StartUpOptions,
  type StartUpSettings,
} from "./start-up/decision.js";
import { createLaunchesTable, markLaunch } from "./start-up/launches.js";
import type { RunBody } from "./workflow.js";

export type { RunAttributes, RunFilter, RunRecord };

export interface RunStart {
  /** Allocated by the caller, so that a start whose outcome is unknown can be repeated. */
  readonly id: string;
  readonly input: string;
  /** Counted from when the run is first taken off the queue, across restarts and time the server is down. */
  readonly timeoutMs: number;
  readonly attributes: RunAttributes;
}

export type RunsState = { readonly status: "running" } | ({ readonly status: "held" } & Hold);

export interface DurableRuns {
  /** Held runs are not executed, and starts and results are refused, until another process launches the library. */
  readonly state: RunsState;
  /** Let runs begin. Those taken off the queue earlier have waited for this. Does nothing while they are held. */
  ready(): void;
  /** Resolves once the run is committed. An ID in use is `existing`: its run is left as it is, whatever the input. */
  start(run: RunStart): Promise<"started" | "existing">;
  /** Waits for the run to end, and for an unknown ID until one is started under it. Rejects if the run failed. */
  result(id: string): Promise<string>;
  list(filter: RunFilter): Promise<RunRecord[]>;
  /** The unfinished runs of other epochs, which this process does not execute. */
  listOtherEpochs(): Promise<RunRecord[]>;
  /** Cancel the run unless it has succeeded or failed, whatever its epoch, and answer what it then is, if there is one. */
  cancel(id: string): Promise<RunRecord | undefined>;
  /**
   * Whether anything of the run still goes on in this process, also when the database says that it has ended. A run that
   * was cancelled goes on until all that it had begun has stopped and is stored.
   */
  isUnderWay(id: string): boolean;
  /**
   * Refuse everything else, take no more runs off the queue and wait up to `graceMs` until none that has begun can
   * still act or is being stored, its end included. A run whose steps this process has begun to save goes on
   * meanwhile, and is cut off a moment before the end of the wait. Any other, also one taken up again, stops at once.
   * One that has not ended stays pending for the next launch. A later call can only
   * shorten the wait, and returns the first one's promise, which says how many were still going at its end. While held,
   * that is calls.
   * Until what is still going after that has stopped too, the process cannot open durable runs again.
   */
  close(graceMs: number): Promise<CloseResult>;
}

export type RunsSettings = LibrarySettings & StartUpSettings;

interface OpeningOptions extends LibraryOptions, StartUpOptions {
  readonly body: RunBody;
  /** Gets what goes wrong as the requests to cancel runs are decided, and never throws. */
  readonly log: (entry: LogEntry) => void;
  /** For runs that occupy automations. */
  readonly occupying?: Occupying;
}

/** The library keeps its runtime in globals, so a process has one. */
let isOpen = false;

const release = () => {
  isOpen = false;
};

/**
 * Launch the library on the database, which gets its tables if it has none, or hold the runs if a launch is not safe.
 * No run begins before `ready()`. The tables of the server's own store have to be there, since the requests to cancel a run
 * are read from one of them.
 */
export async function openDurableRuns(options: OpeningOptions): Promise<DurableRuns> {
  if (isOpen) {
    throw new Error("This process already has durable runs open");
  }
  const { body, log, occupying, ...given } = options;
  const settings: RunsSettings = { ...defaults, ...startUpDefaults, ...given };
  if (settings.epoch === "") {
    // The library would take DBOS__APPVERSION for it.
    throw new Error("The epoch of durable runs is empty");
  }
  isOpen = true;
  ignoreCloudEnvironment();
  try {
    return await holdOrLaunch(settings, { body, log, ...(occupying && { occupying }) });
  } catch (error) {
    release();
    throw error;
  }
}

async function holdOrLaunch(settings: RunsSettings, executing: Pick<OpeningOptions, "body" | "log" | "occupying">) {
  const database = await openDatabase(settings, executing.log);
  const prepared = await prepareLaunch(database, settings, executing.occupying).catch(async (error: unknown) => {
    await database.close();
    throw error;
  });
  if ("hold" in prepared) {
    return heldRuns({ database, epoch: settings.epoch, hold: prepared.hold, release });
  }
  await database.close();
  return launchRuns({ settings, ...executing, launch: prepared.launch, release });
}

/**
 * Mark the launch to be made, unless there is a reason to hold the runs. Either way the runs of this epoch have their
 * automations before anybody can start another. A launch that fails at that is not marked: it would fail as well if the
 * runs were held for it.
 */
async function prepareLaunch(database: RunsDatabase, settings: RunsSettings, occupying?: Occupying) {
  await database.createTables();
  await createLaunchesTable(database);
  const hold = await reasonToHold(database, settings);
  await occupying?.takeOver(settings.epoch);
  return hold ? { hold } : { launch: await markLaunch(database, settings.clock.now()) };
}
