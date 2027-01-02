import type { ReadSavedRunStatsParams, ReadSavedRunStatsWindow } from "@quasit/api";
import type { RunSummary } from "@quasit/core";

import { durationFigures } from "./durations.js";
import { runsKept } from "./filter.js";

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

/**
 * The windows `GET /v2/runs/stats` answers, by the name a query gives, each with the length of its slices. A day is
 * exactly 24 hours and every slice ends a whole number of slices before the request, so no clock or zone enters.
 */
const windows: Record<ReadSavedRunStatsWindow, { windowMs: number; sliceMs: number }> = {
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

/** The window and the filter `GET /v2/runs/stats` asks for, in parameters the API document has checked. */
export function statsQuery({ window = "24h", ...asked }: ReadSavedRunStatsParams): StatsQuery {
  return { ...windows[window], keep: runsKept(asked) };
}

interface Slice {
  readonly from: string;
  runs: number;
  failed: number;
}

function emptySlices(from: number, windowMs: number, sliceMs: number) {
  return Array.from({ length: windowMs / sliceMs }, (_, index): Slice => ({
    from: new Date(from + index * sliceMs).toISOString(),
    runs: 0,
    failed: 0,
  }));
}

function countInSlice(slice: Slice | undefined, status: RunSummary["status"]) {
  if (slice) {
    slice.runs += 1;
  }
  if (slice && status === "failed") {
    slice.failed += 1;
  }
}

/**
 * Figures for the runs that started in the window ending at `to`, counted one summary at a time so that only the
 * durations of the window's ended runs are held.
 */
export function statsTally({ windowMs, sliceMs, keep }: StatsQuery, to: number) {
  const from = to - windowMs;
  const slices = emptySlices(from, windowMs, sliceMs);
  const durations: number[] = [];
  let runs = 0;
  let previousRuns = 0;
  return {
    add(summary: RunSummary) {
      const { startedAt, endedAt, status } = summary;
      if (!keep(summary)) {
        return;
      }
      if (startedAt >= to || startedAt < from - windowMs) {
        return;
      }
      if (startedAt < from) {
        previousRuns += 1;
        return;
      }
      runs += 1;
      countInSlice(slices[Math.floor((startedAt - from) / sliceMs)], status);
      if (endedAt !== undefined) {
        durations.push(endedAt - startedAt);
      }
    },
    answer() {
      const durationMs = durationFigures(durations);
      const range = { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
      return { ...range, runs, previousRuns, ...durationMs, slices };
    },
  };
}
