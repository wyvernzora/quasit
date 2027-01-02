import { setTimeout as sleep } from "node:timers/promises";

import { failure, isPassing } from "../store/failure.js";
import type { LogEntry } from "../server/log-sink.js";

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

const waitingForChecks = { msg: "run waiting for the check of its owner", code: "owner_check_unavailable" };

/**
 * Rejects if the runs close, or if the run was cancelled or taken over. Waits, however long, for a database that cannot
 * tell. It records no step, and none of the run may be under way.
 */
export const refuseStopped = (id: string, reading: Reading) =>
  checkPatiently(id, () => checkStopped(id, reading.closing), reading);

/** What the check finds, however long the database takes. It rejects if the check tells of anything else. */
export const checkPatiently = <Found>(id: string, check: () => Promise<Found>, reading: Reading) =>
  patiently(id, { read: check, isPassing: isPassingCheck, waiting: waitingForChecks }, reading);

/**
 * A cancellation clears the claim, so it is asked for first: it would otherwise look like a run that was taken over. The
 * library tries each check again for as long as the database is away, so a close lets none begin.
 */
async function checkStopped(id: string, closing: AbortSignal) {
  closing.throwIfAborted();
  await refuseCancelled(id);
  closing.throwIfAborted();
  await refuseLost(id);
  closing.throwIfAborted();
}

/** A check fails with an error that has the error of its query as its cause. */
export const isPassingCheck = (error: unknown) => error instanceof Error && isPassing(failure(error.cause));

/**
 * What `read` answers, however long the database takes. No step of the run may be under way. For what is no run, give
 * what `refuse` is to look at between two tries.
 */
export const readPatiently = <T>(
  id: string,
  asked: PatientRead<T>,
  reading: Reading,
  refuse = () => refuseStopped(id, reading),
) => patiently(id, asked, reading, refuse);

/** `refuse` comes between two tries, and what it throws is not tried again. */
async function patiently<T>(
  id: string,
  { read, isPassing: isPassingRead, waiting }: PatientRead<T>,
  reading: Reading,
  refuse?: () => Promise<void>,
): Promise<T> {
  for (let failures = 1; ; failures += 1) {
    try {
      return await read();
    } catch (error) {
      if (!isPassingRead(error)) {
        throw error;
      }
    }
    await pauseAfter(failures, { ...waiting, runId: id }, reading);
    await refuse?.();
  }
}

/** The pause after so many tries that failed. The log has the line once, after the tries that follow soon. */
async function pauseAfter(failures: number, line: Omit<LogEntry, "level">, { schedule, log, closing }: Reading) {
  if (failures === schedule.soonMs.length + 1) {
    log({ level: "warn", ...line });
  }
  // Not the library's sleep, which would record a step. The jitter keeps runs that wait together from trying together.
  const pauseMs = schedule.soonMs[failures - 1] ?? schedule.slowMs * (0.5 + Math.random());
  await sleep(pauseMs, undefined, { signal: closing });
}
