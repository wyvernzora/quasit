import { setTimeout as sleep } from "node:timers/promises";

import type { LogEntry } from "../../triggers/run.js";
import { isQueryTimeout, refuseCancelled, savedSteps } from "../library.js";

export interface ReadSchedule {
  /** The pauses before the tries that follow soon. */
  readonly soonMs: readonly number[];
  /** The middle of the pauses after those, each of which is between half as long and half as long again. */
  readonly slowMs: number;
}

/**
 * Each try has itself waited for the library's query timeout, 30 seconds, so the first four take about two minutes, and
 * only a database that is slow for longer is worth a line. A minute is also the longest pause of the library's own
 * retries of a lost connection.
 */
export const readSchedule: ReadSchedule = { soonMs: [1_000, 2_000, 4_000], slowMs: 60_000 };

export interface Reading {
  readonly schedule: ReadSchedule;
  readonly log: (entry: LogEntry) => void;
  /** Ends a pause at once, by an error. */
  readonly closing: AbortSignal;
}

/**
 * The names of the steps the run has saved, by their number, however long the database takes to answer. Only the
 * library's query timeout is waited out: a lost connection is the library's to retry. The run must not have recorded a
 * step.
 */
export async function awaitSavedSteps(id: string, { schedule, log, closing }: Reading) {
  for (let failures = 1; ; failures += 1) {
    try {
      return await savedSteps(id);
    } catch (error) {
      if (!isQueryTimeout(error)) {
        throw error;
      }
    }
    if (failures === schedule.soonMs.length + 1) {
      log({ level: "warn", msg: "run waiting for its saved steps", code: "saved_steps_timeout", runId: id });
    }
    // Not the library's sleep, which would record a step. The jitter keeps runs that wait together from trying together.
    const pauseMs = schedule.soonMs[failures - 1] ?? schedule.slowMs * (0.5 + Math.random());
    await sleep(pauseMs, undefined, { signal: closing });
    await refuseCancelled(id);
  }
}
