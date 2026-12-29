import type { LibrarySettings } from "../library.js";
import { type RunRecord, unfinishedRuns } from "../records.js";
import { maxRecoveryAttempts } from "../workflow.js";

import type { RunsDatabase } from "./database.js";
import { type Clock, forgetLaunches, lastTwoFailed, systemClock } from "./launches.js";

export interface StartUpOptions {
  /** Hold the runs whatever their state, for an operator to look at them. */
  readonly hold?: boolean;
  readonly clock?: Clock;
}

export type StartUpSettings = Required<StartUpOptions>;

export const startUpDefaults: StartUpSettings = {
  hold: false,
  clock: systemClock,
};

/** Why the library is not launched, with the runs concerned. */
export interface Hold {
  readonly reason: keyof typeof holdReasons;
  readonly runs: readonly string[];
}

export const holdReasons = {
  requested: "they were asked to be",
  /** The runs are those of this epoch that are pending: any of them, or none, may be the cause. */
  failed_launches: "the last two launches failed",
  /** The runs are those that would be given up if the launch after this one had to recover them. */
  no_headroom: "a launch could spend the last attempt of a run",
} as const;

/** Decide from the database alone whether to hold the runs instead of launching the library. */
export async function reasonToHold(
  database: RunsDatabase,
  { epoch, hold }: LibrarySettings & StartUpSettings,
): Promise<Hold | undefined> {
  if (hold) {
    // An operator is looking, so the next launch without the option gets to try again.
    await forgetLaunches(database);
    return { reason: "requested", runs: [] };
  }
  const own = (await unfinishedRuns(database.client)).filter(run => run.epoch === epoch);
  if (await lastTwoFailed(database)) {
    return { reason: "failed_launches", runs: idsOf(own.filter(run => run.status === "PENDING")) };
  }
  // A launch takes a run off the queue once more, and the library gives up one taken more than the maximum and once.
  const spent = own.filter(run => run.attempts >= maxRecoveryAttempts);
  return spent.length > 0 ? { reason: "no_headroom", runs: idsOf(spent) } : undefined;
}

const idsOf = (runs: RunRecord[]) => runs.map(({ id }) => id);
