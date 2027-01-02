import { expect, test } from "vitest";

import { nextText } from "../../src/automations/words.js";

const now = new Date(2026, 11, 30, 9, 30).getTime();

test.each([
  [new Date(2026, 11, 30, 23, 59), "23:59"],
  [new Date(2026, 11, 31, 0, 0), "tomorrow 00:00"],
  [new Date(2027, 0, 1, 7, 0), "Fri 1 Jan 2027 07:00"],
])("a schedule that comes due at %s is told as %s", (at, text) => {
  expect(nextText(at.getTime(), now)).toBe(text);
});
