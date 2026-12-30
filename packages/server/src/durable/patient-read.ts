import { setTimeout as sleep } from "node:timers/promises";

import type { LogEntry } from "../triggers/run.js";

import { refuseCancelled, refuseLost } from "./library.js";

export interface ReadSchedule {
  /** The pauses before the tries that follow soon. */
  readonly soonMs: readonly number[];
  /** The middle of the pauses after those, each of which is between half as long and half as long again. */
  readonly slowMs: number;
}

/**
 * A try that waits for the library's query timeout takes 30 seconds, so the first four take about two minutes, and only
 * a database that is slow for longer is worth a line. A minute is also the longest pause of the library's own retries
 * of a lost connection.
 */
export const readSchedule: ReadSchedule = { soonMs: [1_000, 2_000, 4_000], slowMs: 60_000 };

export interface Reading {
  readonly schedule: ReadSchedule;
  readonly log: (entry: LogEntry) => void;
  /** Ends a pause at once, by an error. */
  readonly closing: AbortSignal;
}

export interface PatientRead<T> {
  readonly read: () => Promise<T>;
  /** Whether the read is tried again after this failure. Any other is the read's. */
  readonly isPassing: (error: unknown) => boolean;
  /** What the log says, once, of a run that still waits after the tries that follow soon. */
  readonly waiting: { readonly msg: string; readonly code: string };
}

/**
 * Rejects if the runs close, or if the run was cancelled or taken over. A cancellation clears the claim, so it is asked
 * for first: it would otherwise look like a run that was taken over. The library tries each check again for as long as
 * the database is away, so a close lets none begin.
 */
export async function refuseStopped(id: string, closing: AbortSignal) {
  closing.throwIfAborted();
  await refuseCancelled(id);
  closing.throwIfAborted();
  await refuseLost(id);
}

/** What `read` answers, however long the database takes. The run must not have recorded a step. */
export async function readPatiently<T>(
  id: string,
  { read, isPassing, waiting }: PatientRead<T>,
  { schedule, log, closing }: Reading,
): Promise<T> {
  for (let failures = 1; ; failures += 1) {
    try {
      return await read();
    } catch (error) {
      if (!isPassing(error)) {
        throw error;
      }
    }
    if (failures === schedule.soonMs.length + 1) {
      log({ level: "warn", ...waiting, runId: id });
    }
    // Not the library's sleep, which would record a step. The jitter keeps runs that wait together from trying together.
    const pauseMs = schedule.soonMs[failures - 1] ?? schedule.slowMs * (0.5 + Math.random());
    await sleep(pauseMs, undefined, { signal: closing });
    await refuseCancelled(id);
    // The library tries a check again for as long as the database is away, so a close lets none begin.
    closing.throwIfAborted();
    await refuseLost(id);
  }
}
