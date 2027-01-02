import type { ReadSavedRunStatsParams, SavedRunStats } from "@quasit/api";

import { statsQuery, statsTally } from "../../../runs/stats.js";

import { type ClassifiedStatus, classifiedStatuses } from "./classification.js";
import type { ClassifiedRun } from "./run.js";
import { servedSummary } from "./served.js";

const unfinished = ["queued", "running", "stopping", "blocked"] as const;

interface ActiveRuns {
  readonly count: number;
  /** ISO 8601 in UTC. Absent when there is none. */
  readonly oldestCreatedAt?: string;
}

export interface ClassifiedStats extends Omit<SavedRunStats, "byStatus" | "active"> {
  readonly byStatus: Readonly<Record<ClassifiedStatus, number>>;
  /** The unfinished runs, whenever they were created. */
  readonly active: Readonly<Record<(typeof unfinished)[number], ActiveRuns>>;
}

/**
 * Figures for the runs created in the window that ends at `to`, and for every unfinished run whenever it was created.
 * Each run is to be added once.
 */
export function classifiedTally(asked: ReadSavedRunStatsParams, to: number) {
  const query = statsQuery(asked);
  const from = to - query.windowMs;
  const figures = statsTally(query, to);
  const byStatus = Object.fromEntries(classifiedStatuses.map(status => [status, 0])) as Record<
    ClassifiedStatus,
    number
  >;
  const active = activeTally();
  return {
    /** Epoch milliseconds. A run that was created before this counts only while it is unfinished. */
    since: from - query.windowMs,
    add(run: ClassifiedRun) {
      const served = servedSummary(run);
      if (!query.keep(served)) {
        return;
      }
      figures.add(served);
      active.add(run);
      if (run.createdAt >= from && run.createdAt < to) {
        byStatus[run.status] += 1;
      }
    },
    answer(): ClassifiedStats {
      return { ...figures.answer(), byStatus, active: active.answer() };
    },
  };
}

function activeTally() {
  const counts = unfinished.map(status => ({ status, count: 0, oldest: Infinity }));
  return {
    add({ status, createdAt }: ClassifiedRun) {
      const counted = counts.find(entry => entry.status === status);
      if (counted) {
        counted.count += 1;
        counted.oldest = Math.min(counted.oldest, createdAt);
      }
    },
    answer() {
      const entries = counts.map(({ status, count, oldest }): [string, ActiveRuns] => [
        status,
        { count, ...(count > 0 && { oldestCreatedAt: new Date(oldest).toISOString() }) },
      ]);
      return Object.fromEntries(entries) as ClassifiedStats["active"];
    },
  };
}
