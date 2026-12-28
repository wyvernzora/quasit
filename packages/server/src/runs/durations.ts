/**
 * The value at the nearest rank `ceil(percent / 100 * n)` of sorted values, the rank computed in integers, which a
 * fraction such as 0.95 could push past a whole number, and the value rounded to whole milliseconds.
 */
function nearestRank(sorted: readonly number[], percent: number) {
  return Math.round(sorted[Math.ceil((percent * sorted.length) / 100) - 1] ?? 0);
}

/** The median and 95th percentile of the durations, sorting them, or false when there are none. */
export function durationFigures(durations: number[]) {
  durations.sort((a, b) => a - b);
  return (
    durations.length > 0 && {
      durationMs: { median: nearestRank(durations, 50), p95: nearestRank(durations, 95) },
    }
  );
}
