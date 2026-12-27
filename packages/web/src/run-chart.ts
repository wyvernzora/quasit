import { count, periodWords, type Slice } from "./run-metrics.js";
import type { Period } from "./run-query.js";

/** The chart's height in pixels, which the tallest bar fills. */
export const chartHeight = 96;

/** The least height of a bar's failed part, so that one failure among many still shows. */
export const leastFailed = 8;

/** A bar: the heights of its succeeded and failed parts in pixels, its axis label, and its tooltip. */
export interface Bar {
  readonly ok: number;
  readonly failed: number;
  readonly label: string;
  readonly tip: string;
}

const two = (value: number) => String(value).padStart(2, "0");
const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "short" });

/** A slice's start as its tooltip names it, in the browser's time zone: a time of day, a weekday, or a date. */
function when(from: string, period: Period) {
  const at = new Date(from);
  if (period === "1h" || period === "24h") return two(at.getHours()) + ":" + two(at.getMinutes());
  return period === "7d" ? weekday.format(at) : date.format(at);
}

/**
 * The axis label under the bar at `index`: every third bar's time for the last hour, every third bar's hour for 24
 * hours, every day's weekday for 7 days and every fifth day's date for 30 days; an empty label elsewhere.
 */
export function axisLabel(from: string, period: Period, index: number) {
  if (period === "7d") return when(from, period);
  if (period === "30d") return index % 5 === 0 ? when(from, period) : "";
  if (index % 3 !== 0) return "";
  return period === "24h" ? two(new Date(from).getHours()) : when(from, period);
}

/**
 * One bar per slice, as tall as its runs against the busiest slice in a chart `height` pixels tall: the succeeded part
 * below and the failed part stacked on top, at least `leastFailed` pixels when there is any failure.
 */
export function bars(slices: readonly Slice[], period: Period, height = chartHeight): Bar[] {
  const most = Math.max(1, ...slices.map(slice => slice.runs));
  return slices.map(({ from, runs, failed }, index) => ({
    ok: Math.round(((runs - failed) / most) * height),
    failed: failed ? Math.max(leastFailed, Math.round((failed / most) * height)) : 0,
    label: axisLabel(from, period, index),
    tip: when(from, period) + ", " + count(runs) + " runs" + (failed ? ", " + String(failed) + " failed" : ""),
  }));
}

/** The chart's totals, as the line under it says them. */
export function chartSummary(slices: readonly Slice[], period: Period) {
  const runs = slices.reduce((sum, slice) => sum + slice.runs, 0);
  const failed = slices.reduce((sum, slice) => sum + slice.failed, 0);
  const { words, per } = periodWords(period);
  const totals = count(runs) + " runs, " + String(failed) + " failed";
  return {
    line: totals + ", one bar per " + per + ".",
    label: "Runs per " + per + " by result, " + words + ". " + totals + ".",
  };
}
