import { expect, test } from "vitest";

import { readTime, timeText } from "../../../src/task/limits/time.js";

test.each([
  [0, "0s"],
  [1500, "1500ms"],
  [90_000, "90s"],
  [5_400_000, "90m"],
])("%i ms are shown as %s, which reads as the same number", (ms, text) => {
  expect(timeText(ms)).toBe(text);
  expect(readTime(text)).toBe(ms);
});

test('"  30 s " reads as 30000 ms', () => {
  expect(readTime("  30 s ")).toBe(30_000);
});

test.each(["", "30", "1.5s", "-1s", "1m30s"])("%j is no time", text => {
  expect(readTime(text)).toBeUndefined();
});
