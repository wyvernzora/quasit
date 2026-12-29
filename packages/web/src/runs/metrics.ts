import type { RunStatsSlicesItem, RunStatus } from "@quasit/api";

import { formatDuration } from "../format/durations.js";

import type { Period } from "./query.js";

/** The figures `GET /runs/stats` answers for a period. */
export interface RunStats {
  readonly runs: number;
  readonly previousRuns: number;
  readonly byStatus: Readonly<Record<string, number>>;
  readonly durationMs?: { readonly median: number; readonly p95: number };
  readonly slices: readonly Slice[];
  readonly running: { readonly count: number; readonly oldestStartedAt?: string };
}

/** One slice of a period: when it starts, the runs that started in it and how many of those failed. */
export type Slice = RunStatsSlicesItem;

/** A period as the design names it: on its button, in the heading, per bar, and the period before it. */
export interface PeriodWords {
  readonly id: Period;
  readonly label: string;
  readonly words: string;
  readonly per: string;
  readonly before: string;
}

const words: Record<Period, PeriodWords> = {
  "1h": { id: "1h", label: "Last hour", words: "the last hour", per: "5 minutes", before: "the hour before" },
  "24h": { id: "24h", label: "24 hours", words: "the last 24 hours", per: "hour", before: "the 24 hours before" },
  "7d": { id: "7d", label: "7 days", words: "the last 7 days", per: "day", before: "the 7 days before" },
  "30d": { id: "30d", label: "30 days", words: "the last 30 days", per: "day", before: "the 30 days before" },
};

export const periods: readonly PeriodWords[] = Object.values(words);

/** The words of a period. */
export const periodWords = (id: Period) => words[id];

/** A count with thousands separated by commas. */
export const count = (value: number) => value.toLocaleString("en-US");

/** A tile of the figures: its title, value and line under it, a mark beside the value, and a link to the runs. */
export interface Tile {
  readonly title: string;
  readonly value: string;
  readonly sub: string;
  readonly mark?: "failed" | "ok" | "running";
  readonly show?: { readonly text: string; readonly label: string; readonly status: RunStatus };
}

/**
 * How the count compares with the period before, as a whole percentage, or that the period before had none. A period
 * with no run after one with some is down 100%.
 */
function change({ runs, previousRuns }: RunStats, before: string) {
  if (runs && !previousRuns) {
    return "None in " + before;
  }
  const percent = previousRuns ? Math.round(((runs - previousRuns) / previousRuns) * 100) : 0;
  if (percent === 0) {
    return "Same as " + before;
  }
  return (percent > 0 ? "Up " : "Down ") + String(Math.abs(percent)) + "% on " + before;
}

/** The failures as a share of the runs. */
function share(failed: number, runs: number) {
  if (!failed) {
    return "No failures";
  }
  const percent = runs ? (failed / runs) * 100 : 0;
  return (percent < 0.1 ? "Under 0.1%" : percent.toFixed(1) + "%") + " of runs";
}

/** The four tiles: the runs, the failed ones, those running now and how long runs take. */
export function tiles(stats: RunStats, period: Period, now: number): Tile[] {
  const failed = stats.byStatus.failed ?? 0;
  const { count: running, oldestStartedAt } = stats.running;
  const longest = oldestStartedAt === undefined ? 0 : Math.max(0, now - Date.parse(oldestStartedAt));
  const duration = stats.durationMs;
  return [
    { title: "Runs", value: count(stats.runs), sub: change(stats, periodWords(period).before) },
    {
      title: "Failed",
      value: String(failed),
      sub: share(failed, stats.runs),
      mark: failed ? "failed" : "ok",
      ...(failed > 0 && {
        show: { text: "Show failed", label: "Show failed runs in the table below", status: "failed" },
      }),
    },
    {
      title: "Running now",
      value: String(running),
      sub: running ? "Longest " + formatDuration(longest) : "Nothing running",
      ...(running > 0 && {
        mark: "running",
        show: { text: "Show running", label: "Show running runs in the table below", status: "running" },
      }),
    },
    {
      title: "Duration",
      value: duration ? formatDuration(duration.median) + " median" : "—",
      sub: duration ? formatDuration(duration.p95) + " for the slowest 5%" : "No run has ended",
    },
  ];
}
