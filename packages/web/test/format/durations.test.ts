import { expect, test } from "vitest";

import { formatDuration } from "../../src/format/durations.js";

test("a duration reads in ms under a second, in seconds to a tenth under a minute, and in minutes beyond", () => {
  expect([0, 6, 999].map(formatDuration)).toEqual(["0 ms", "6 ms", "999 ms"]);
  expect([1000, 6605, 6712, 59_940].map(formatDuration)).toEqual(["1.0 s", "6.6 s", "6.7 s", "59.9 s"]);
  // A time that rounds to a whole minute reads as one, never as 60.0 s.
  expect([59_950, 60_000, 72_000, 72_400, 3_600_000].map(formatDuration)).toEqual([
    "1 min 0 s",
    "1 min 0 s",
    "1 min 12 s",
    "1 min 12 s",
    "60 min 0 s",
  ]);
});
