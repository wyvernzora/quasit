import { expect, test } from "vitest";

import type { RunStats } from "@quasit/api";

import { tiles } from "../../src/runs/metrics.js";

const byStatus = (counts: Partial<RunStats["byStatus"]> = {}) => ({
  ...{ succeeded: 0, failed: 0, cancelled: 0, running: 0, interrupted: 0 },
  ...counts,
});
const stats = (extra: Partial<RunStats> = {}): RunStats => ({
  from: "2026-12-26T12:00:00.000Z",
  to: "2026-12-27T12:00:00.000Z",
  runs: 1200,
  previousRuns: 1000,
  byStatus: byStatus({ succeeded: 1188, failed: 12 }),
  durationMs: { median: 2400, p95: 7300 },
  slices: [],
  running: { count: 2, oldestStartedAt: "2026-12-27T11:59:00.000Z" },
  ...extra,
});
const now = Date.parse("2026-12-27T12:00:00.000Z");
const subs = (value: RunStats) => tiles(value, "24h", now).map(tile => tile.sub);
const values = (value: RunStats) => tiles(value, "24h", now).map(tile => tile.value);

test("the tiles say the runs, failures, running ones and durations against the period before", () => {
  expect(values(stats())).toEqual(["1,200", "12", "2", "2.4 s median"]);
  expect(subs(stats())).toEqual([
    "Up 20% on the 24 hours before",
    "1.0% of runs",
    "Longest 1 min 0 s",
    "7.3 s for the slowest 5%",
  ]);
});

test("the tiles say down, same, a tiny share, no failures and nothing running", () => {
  expect(subs(stats({ runs: 800 }))[0]).toBe("Down 20% on the 24 hours before");
  expect(subs(stats({ runs: 1002 }))[0]).toBe("Same as the 24 hours before");
  expect(subs(stats({ previousRuns: 0 }))[0]).toBe("None in the 24 hours before");
  expect(subs(stats({ runs: 0, previousRuns: 0, byStatus: byStatus() }))[0]).toBe("Same as the 24 hours before");
  expect(subs(stats({ runs: 0, previousRuns: 1, byStatus: byStatus() }))[0]).toBe("Down 100% on the 24 hours before");
  expect(subs(stats({ runs: 2000, byStatus: byStatus({ failed: 1 }) }))[1]).toBe("Under 0.1% of runs");
  const quiet = stats({ byStatus: byStatus({ succeeded: 1200 }), running: { count: 0 } });
  expect(subs(quiet).slice(1, 3)).toEqual(["No failures", "Nothing running"]);
  expect(tiles(quiet, "24h", now).map(tile => tile.show)).toEqual([undefined, undefined, undefined, undefined]);
  expect(tiles(stats(), "24h", now)[1]?.show?.status).toBe("failed");
});
