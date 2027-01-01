import { expect, test } from "vitest";

import { panelDrawn, readState } from "../../src/notifications/words.js";

test("the panel waits for every read it lists, and a failed one hides it only when no row is left", () => {
  expect(panelDrawn(["reading", "read"], 2)).toBe(false);
  expect(panelDrawn(["read", "read"], 0)).toBe(true);
  expect(panelDrawn(["failed", "read"], 2)).toBe(true);
  expect(panelDrawn(["failed", "read"], 0)).toBe(false);
  expect(panelDrawn(["failed"], 0)).toBe(false);
  expect(panelDrawn(["read"], 0)).toBe(true);
});

test("a read that failed counts as failed though an earlier one answered, so no row is not good news", () => {
  expect(readState(undefined, undefined)).toBe("reading");
  expect(readState([], undefined)).toBe("read");
  expect(readState(undefined, "offline")).toBe("failed");
  expect(readState([], "offline")).toBe("failed");
  expect(panelDrawn([readState([], "offline")], 0)).toBe(false);
});
