import { expect, it } from "vitest";

import { statsQuery, statsTally } from "../../src/runs/stats.js";

const to = Date.parse("2026-12-31T09:17:30.000Z");

it.each([
  { window: "1h", from: "2026-12-31T08:17:30.000Z", second: "2026-12-31T08:22:30.000Z", slices: 12 },
  { window: "24h", from: "2026-12-30T09:17:30.000Z", second: "2026-12-30T10:17:30.000Z", slices: 24 },
  { window: "7d", from: "2026-12-24T09:17:30.000Z", second: "2026-12-25T09:17:30.000Z", slices: 7 },
  { window: "30d", from: "2026-12-01T09:17:30.000Z", second: "2026-12-02T09:17:30.000Z", slices: 30 },
] as const)("begins the window of $window and each of its slices in time", ({ window, from, second, slices }) => {
  const answer = statsTally(statsQuery({ window }), to).answer();
  expect(answer.from).toBe(from);
  expect(answer.slices.slice(0, 2).map(slice => slice.from)).toEqual([from, second]);
  expect(answer.slices).toHaveLength(slices);
});
