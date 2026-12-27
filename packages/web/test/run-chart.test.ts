import { expect, test } from "vitest";

import { axisLabel, bars, chartSummary } from "../src/run-chart.js";

const at = (...parts: [number, number, number, number, number]) => new Date(...parts).toISOString();

test("a bar stacks its failures on its successes against the busiest slice, a failure at least 8 px", () => {
  const slices = [
    { from: at(2026, 11, 27, 9, 0), runs: 100, failed: 25 },
    { from: at(2026, 11, 27, 10, 0), runs: 50, failed: 1 },
    { from: at(2026, 11, 27, 11, 0), runs: 0, failed: 0 },
  ];
  expect(bars(slices, "24h").map(bar => [bar.ok, bar.failed, bar.tip])).toEqual([
    [72, 24, "09:00, 100 runs, 25 failed"],
    [47, 8, "10:00, 50 runs, 1 failed"],
    [0, 0, "11:00, 0 runs"],
  ]);
});

test("the axis labels every third time or hour, every weekday and every fifth date", () => {
  const nine = at(2026, 11, 27, 9, 5);
  expect([0, 1, 2, 3].map(index => axisLabel(nine, "1h", index))).toEqual(["09:05", "", "", "09:05"]);
  expect([0, 1, 3].map(index => axisLabel(nine, "24h", index))).toEqual(["09", "", "09"]);
  expect([0, 1].map(index => axisLabel(nine, "7d", index))).toEqual(["Sun", "Sun"]);
  expect([0, 1, 5].map(index => axisLabel(at(2026, 10, 26, 0, 0), "30d", index))).toEqual(["26 Nov", "", "26 Nov"]);
});

test("the chart's totals name the period and the slice", () => {
  const slices = [
    { from: at(2026, 11, 27, 9, 0), runs: 1200, failed: 3 },
    { from: at(2026, 11, 27, 10, 0), runs: 100, failed: 1 },
  ];
  expect(chartSummary(slices, "7d")).toEqual({
    line: "1,300 runs, 4 failed, one bar per day.",
    label: "Runs per day by result, the last 7 days. 1,300 runs, 4 failed.",
  });
});
