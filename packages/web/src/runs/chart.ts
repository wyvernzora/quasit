import type { SavedRunStatsSlicesItem } from "@quasit/api";

import { count, periodWords } from "./metrics.js";
import type { Period } from "./query.js";

/** The chart's height in pixels, which the tallest bar fills. */
export const chartHeight = 96;

/** The least height of a bar's failed part, so that one failure among many still shows. */
export const leastFailed = 8;

/**
 * A bar: the heights in pixels of its runs that did not fail and of its failed part, its axis label, and its tooltip.
 * The slices count runs and failures only, so the runs that did not fail are one part, succeeded or not.
 */
export interface Bar {
  readonly rest: number;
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
  if (period === "1h" || period === "24h") {
    return two(at.getHours()) + ":" + two(at.getMinutes());
  }
  return period === "7d" ? weekday.format(at) : date.format(at);
}

/**
 * The axis label under the bar at `index`: every third bar's time for the last hour, every third bar's hour for 24
 * hours, every day's weekday for 7 days and every fifth day's date for 30 days; an empty label elsewhere.
 */
export function axisLabel(from: string, period: Period, index: number) {
  if (period === "7d") {
    return when(from, period);
  }
  if (period === "30d") {
    return index % 5 === 0 ? when(from, period) : "";
  }
  if (index % 3 !== 0) {
    return "";
  }
  return period === "24h" ? two(new Date(from).getHours()) : when(from, period);
}

/**
 * One bar per slice, as tall as its runs against the busiest slice in a chart `height` pixels tall: the runs that did
 * not fail below and the failed part stacked on top, at least `leastFailed` pixels when there is any failure.
 */
export function bars(slices: readonly SavedRunStatsSlicesItem[], period: Period, height = chartHeight): Bar[] {
  const most = Math.max(1, ...slices.map(slice => slice.runs));
  return slices.map(({ from, runs, failed }, index) => ({
    rest: Math.round(((runs - failed) / most) * height),
    failed: failed ? Math.max(leastFailed, Math.round((failed / most) * height)) : 0,
    label: axisLabel(from, period, index),
    tip: when(from, period) + ", " + count(runs) + " runs" + (failed ? ", " + String(failed) + " failed" : ""),
  }));
}

const sum = (slices: readonly SavedRunStatsSlicesItem[], key: "runs" | "failed") =>
  slices.reduce((total, slice) => total + slice[key], 0);

/**
 * Whether every run of the chart that did not fail succeeded, as the period's counts by status tell, so its bars can
 * say succeeded. Without the counts that is unknown.
 */
export function allSucceeded(slices: readonly SavedRunStatsSlicesItem[], byStatus?: Readonly<Record<string, number>>) {
  return byStatus !== undefined && (byStatus.succeeded ?? 0) === sum(slices, "runs") - sum(slices, "failed");
}

/**
 * The chart's totals, as the line under it says them: the runs and the failed ones, and when the period's counts by
 * status show runs that neither failed nor succeeded, how many succeeded and how many are other.
 */
export function chartSummary(
  slices: readonly SavedRunStatsSlicesItem[],
  period: Period,
  byStatus?: Readonly<Record<string, number>>,
) {
  const runs = sum(slices, "runs");
  const failed = sum(slices, "failed");
  const succeeded = byStatus?.succeeded ?? 0;
  const { words, per } = periodWords(period);
  const plain = byStatus === undefined || allSucceeded(slices, byStatus);
  const others = plain ? "" : ", " + count(succeeded) + " succeeded, " + count(runs - failed - succeeded) + " other";
  const totals = count(runs) + " runs, " + String(failed) + " failed" + others;
  return {
    line: totals + ", one bar per " + per + ".",
    label: "Runs per " + per + " by result, " + words + ". " + totals + ".",
  };
}
