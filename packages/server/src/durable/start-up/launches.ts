import type { LibrarySettings } from "../library.js";

import { openDatabase, type RunsDatabase } from "./database.js";

const minuteMs = 60_000;

/**
 * How long a launch stays up before it counts as healthy. A run that ends the process later than this is not noticed,
 * and each time costs the runs taken off the queue with it an attempt.
 */
export const probationMs = 5 * minuteMs;

/**
 * Two launches in a row that failed hold the runs if the second began no longer than this after the first. A launch
 * that fails at the end of its probation, and then the 5 minutes a supervisor may wait to restart, fit in.
 */
export const probationWindowMs = 15 * minuteMs;

export interface Clock {
  now(): number;
  /** Call `work` once `ms` have passed, unless the function returned is called before. */
  after(ms: number, work: () => void): () => void;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  after(ms, work) {
    const timer = setTimeout(work, ms).unref();
    return () => {
      clearTimeout(timer);
    };
  },
};

/** A row is a launch that neither began to close nor was up for the probation, so each is of one since the last good one. */
const launchesTable = `
CREATE TABLE IF NOT EXISTS quasit_durable_launches (
  launch bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  began_at double precision NOT NULL
)`;

export async function createLaunchesTable({ pool }: RunsDatabase) {
  await pool.query(launchesTable);
}

/** Whether the last two launches are both marked and the second began within the window after the first. */
export async function lastTwoFailed({ pool }: RunsDatabase) {
  const newest = "SELECT began_at FROM quasit_durable_launches ORDER BY launch DESC LIMIT 2";
  const { rows } = await pool.query(newest);
  const [last, previous] = rows as { began_at: number }[];
  return last !== undefined && previous !== undefined && last.began_at - previous.began_at <= probationWindowMs;
}

/** Forget the launches so far, or only those that began before a time. */
export async function forgetLaunches({ pool }: RunsDatabase, before = Infinity) {
  await pool.query("DELETE FROM quasit_durable_launches WHERE began_at < $1", [before]);
}

/** Commit the mark of a launch about to be made, and return its number. */
export async function markLaunch({ pool }: RunsDatabase, beganAt: number) {
  const insert = "INSERT INTO quasit_durable_launches (began_at) VALUES ($1) RETURNING launch";
  const { rows } = await pool.query(insert, [beganAt]);
  return (rows as [{ launch: string }])[0].launch;
}

/** Remove the marks of this launch and of those before it, over sessions of its own: the library may be shut down. */
export async function clearLaunch(settings: LibrarySettings, launch: string) {
  const database = await openDatabase(settings);
  try {
    await database.pool.query("DELETE FROM quasit_durable_launches WHERE launch <= $1", [launch]);
  } finally {
    await database.close();
  }
}

/** Call `pass` after the probation, and again after another each time it fails. Returns what calls this off for good. */
export function onProbation(clock: Clock, pass: () => Promise<void>) {
  let isOver = false;
  let callOff: () => void;
  const wait = () => {
    if (isOver) {
      return;
    }
    callOff = clock.after(probationMs, () => {
      pass().catch(wait);
    });
  };
  wait();
  return () => {
    isOver = true;
    callOff();
  };
}
