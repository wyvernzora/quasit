import { expect, test } from "vitest";

import { duration, formatDuration, rowLabel } from "../src/row-text.js";
import type { Call } from "../src/trace.js";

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

test("a row shows its call's duration, and says it in its accessible name, as the same text", () => {
  const call: Call = {
    ...{ id: "c", name: "kv/set", driver: "host", task: false, status: "succeeded", startedAt: 0, durationMs: 6712 },
    ...{ messages: [], retries: [], children: [] },
  };
  expect(duration(call)).toBe("6.7 s");
  expect(rowLabel(call, { onPath: false, origin: false, completed: false })).toBe("kv/set, host, succeeded, 6.7 s");
  const running: Call = { ...call, status: "running" };
  delete running.durationMs;
  expect(duration(running)).toBe("");
});
