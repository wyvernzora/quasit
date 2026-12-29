import { expect, test } from "vitest";

import { readTime, timeText } from "../../../src/task/limits/time.js";

test.each([
  [0, "0s"],
  [1, "1ms"],
  [1500, "1500ms"],
  [30_000, "30s"],
  [90_000, "90s"],
  [120_000, "2m"],
  [5_400_000, "90m"],
  [7_200_000, "2h"],
  [Number.MAX_SAFE_INTEGER, "9007199254740991ms"],
])("%i ms are shown as %s, which reads as the same number", (ms, text) => {
  expect(timeText(ms)).toBe(text);
  expect(readTime(text)).toBe(ms);
});

test.each([
  ["  30 s ", 30_000],
  ["0ms", 0],
  ["007m", 420_000],
])("%j reads as %i ms", (text, ms) => {
  expect(readTime(text)).toBe(ms);
});

test.each([
  "",
  " ",
  "30",
  "s",
  "1.5s",
  "-1s",
  "1e3ms",
  "30 seconds",
  "30S",
  "30Ms",
  "1m30s",
  "3 0s",
  "9007199254740991s",
])("%j is no time", text => {
  expect(readTime(text)).toBeUndefined();
});
