import type { ReadRunStatsParams, ReadRunStatsWindow } from "@quasit/api";
import { type RunSummary, runStatuses } from "@quasit/core";

import { runsKept } from "./filter.js";

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

/**
 * The windows `GET /runs/stats` answers, by the name a query gives, each with the length of its slices. A day is
 * exactly 24 hours and every slice ends a whole number of slices before the request, so no clock or zone enters.
 */
const windows: Record<ReadRunStatsWindow, { windowMs: number; sliceMs: number }> = {
  "1h": { windowMs: hour, sliceMs: 5 * minute },
  "24h": { windowMs: day, sliceMs: hour },
  "7d": { windowMs: 7 * day, sliceMs: day },
  "30d": { windowMs: 30 * day, sliceMs: day },
};

interface StatsQuery {
  readonly windowMs: number;
  readonly sliceMs: number;
  readonly keep: (summary: RunSummary) => boolean;
}

/** The window and the filter `GET /runs/stats` asks for, in parameters the API document has checked. */
export function statsQuery({ window = "24h", ...asked }: ReadRunStatsParams): StatsQuery {
  return { ...windows[window], keep: runsKept(asked) };
}

/**
 * The value at the nearest rank `ceil(percent / 100 * n)` of sorted values, the rank computed in integers, which a
 * fraction such as 0.95 could push past a whole number, and the value rounded to whole milliseconds.
 */
function nearestRank(sorted: readonly number[], percent: number) {
  return Math.round(sorted[Math.ceil((percent * sorted.length) / 100) - 1] ?? 0);
}

/**
 * Figures for the runs that started in the window ending at `to`, and for every run still running whenever it started,
 * counted one summary at a time so that only the durations of the window's ended runs are held.
 */
export function statsTally({ windowMs, sliceMs, keep }: StatsQuery, to: number) {
  const from = to - windowMs;
  const byStatus = Object.fromEntries(runStatuses.map(status => [status, 0])) as Record<RunSummary["status"], number>;
  const slices = Array.from({ length: windowMs / sliceMs }, (_, index) => ({
    from: new Date(from + index * sliceMs).toISOString(),
    runs: 0,
    failed: 0,
  }));
  const durations: number[] = [];
  let runs = 0;
  let previousRuns = 0;
  const running = { count: 0, oldest: Infinity };
  return {
    add(summary: RunSummary) {
      const { startedAt, endedAt, status } = summary;
      if (!keep(summary)) {
        return;
      }
      if (status === "running") {
        running.count += 1;
      }
      if (status === "running") {
        running.oldest = Math.min(running.oldest, startedAt);
      }
      if (startedAt >= to || startedAt < from - windowMs) {
        return;
      }
      if (startedAt < from) {
        previousRuns += 1;
        return;
      }
      runs += 1;
      byStatus[status] += 1;
      const slice = slices[Math.floor((startedAt - from) / sliceMs)];
      if (slice) {
        slice.runs += 1;
      }
      if (slice && status === "failed") {
        slice.failed += 1;
      }
      if (endedAt !== undefined) {
        durations.push(endedAt - startedAt);
      }
    },
    answer() {
      durations.sort((a, b) => a - b);
      const durationMs = durations.length > 0 && {
        durationMs: { median: nearestRank(durations, 50), p95: nearestRank(durations, 95) },
      };
      const range = { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
      const oldest = running.count > 0 && { oldestStartedAt: new Date(running.oldest).toISOString() };
      const now = { running: { count: running.count, ...oldest } };
      return { ...range, runs, previousRuns, byStatus, ...durationMs, slices, ...now };
    },
  };
}
