import { expect, test } from "vitest";

import { isBoolean, isKeptPlan, isOverlay, storedValue } from "../src/stored.js";

test("a kept value its reader takes is read back", () => {
  expect(storedValue("true", false, isBoolean)).toBe(true);
  const plan = { input: "{}", answers: "{}" };
  expect(storedValue(JSON.stringify(plan), { input: "", answers: "" }, isKeptPlan)).toEqual(plan);
  const overlay = { "tasks/a/task.ts": { text: "x", base: null }, "tasks/b/task.ts": { text: null, base: "y" } };
  expect(storedValue(JSON.stringify(overlay), {}, isOverlay)).toEqual(overlay);
  expect(storedValue(null, false, isBoolean)).toBe(false);
});

test("kept text that does not parse, or parses to another shape, reads as nothing kept", () => {
  expect(storedValue("{", {}, isOverlay)).toEqual({});
  expect(storedValue("{", false, isBoolean)).toBe(false);
  expect(storedValue('"yes"', false, isBoolean)).toBe(false);
  const plan = { input: "{}", answers: "{}" };
  expect(storedValue('{"input":"{}"}', plan, isKeptPlan)).toBe(plan);
  expect(storedValue("[]", plan, isKeptPlan)).toBe(plan);
  expect(storedValue('{"a":{"text":1,"base":null}}', {}, isOverlay)).toEqual({});
  expect(storedValue('{"a":"text"}', {}, isOverlay)).toEqual({});
  expect(storedValue("null", {}, isOverlay)).toEqual({});
});
