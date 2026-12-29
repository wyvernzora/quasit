import { defaults, type LibraryOptions, type LibrarySettings } from "./library.js";
import type { RunAttributes, RunFilter, RunRecord } from "./records.js";
import { launchRuns } from "./running.js";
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
  /** Cancel the run unless it has succeeded or failed, whatever its epoch, and answer what it then is, if there is one. */
  cancel(id: string): Promise<RunRecord | undefined>;
  /**
   * Refuse everything else, take no more runs off the queue and wait up to `graceMs` for those that have begun.
   * One that is still running then stays pending for the next launch. Every call returns the first one's promise.
   */
  close(graceMs: number): Promise<void>;
}

/** The library keeps its runtime in globals, so a process has one. */
let isOpen = false;

const release = () => {
  isOpen = false;
};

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
  try {
    return await launchRuns({ settings, body, release });
  } catch (error) {
    release();
    throw error;
  }
}
