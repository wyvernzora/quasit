import { expect, it } from "vitest";

import { durationFigures } from "../../src/runs/durations.js";

it("takes the median and the 95th percentile by the nearest rank, which of 20 durations is not the longest", () => {
  const twenty = Array.from({ length: 20 }, (_, index) => (((index * 7) % 20) + 1) * 10);
  expect(durationFigures(twenty)).toEqual({ durationMs: { median: 100, p95: 190 } });
});
