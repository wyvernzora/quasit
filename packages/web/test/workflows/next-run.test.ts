import { expect, test } from "vitest";

import { nextRunText } from "../../src/workflows/next-run.js";

const now = new Date(2026, 11, 27, 9, 15, 0).getTime();
const at = (day: number, hour: number, minute: number, second = 0) =>
  new Date(2026, 11, day, hour, minute, second).getTime();

test("a workflow switched off, or one the server cannot run, has no next time", () => {
  expect(nextRunText("off", at(27, 9, 16), now)).toBe("Off");
  expect(nextRunText("off", undefined, now)).toBe("Off");
  expect(nextRunText("broken", at(27, 9, 16), now)).toBe("Blocked");
});

test("without a time from the server, the next run is a dash", () => {
  expect(nextRunText("on", undefined, now)).toBe("—");
});

test("within a minute it counts seconds, within the hour minutes", () => {
  expect(nextRunText("on", now + 42_000, now)).toBe("in 42 s");
  expect(nextRunText("on", now + 41_200, now)).toBe("in 42 s");
  expect(nextRunText("on", now - 3000, now)).toBe("in 0 s");
  expect(nextRunText("on", now + 59_000, now)).toBe("in 59 s");
  expect(nextRunText("on", now + 60_000, now)).toBe("in 1 min");
  expect(nextRunText("on", now + 12 * 60_000 + 20_000, now)).toBe("in 12 min");
  expect(nextRunText("on", now + 59 * 60_000, now)).toBe("in 59 min");
});

test("later it is a time of day, tomorrow's marked, and a date after that", () => {
  expect(nextRunText("on", at(27, 10, 15), now)).toBe("10:15");
  expect(nextRunText("on", at(27, 17, 40), now)).toBe("17:40");
  expect(nextRunText("on", at(28, 7, 0), now)).toBe("07:00 tomorrow");
  expect(nextRunText("on", at(30, 7, 0), now)).toBe("30 Dec 07:00");
});
