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
