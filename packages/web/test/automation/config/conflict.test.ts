import { expect, test } from "vitest";

import { sameJson } from "../../../src/automation/config/conflict.js";

test("JSON values are the same whatever the order of their keys, and differ in anything else", () => {
  expect(sameJson({ a: 1, b: [1, { c: null }] }, { b: [1, { c: null }], a: 1 })).toBe(true);
  expect(sameJson({ a: 1 }, { a: 1, b: undefined })).toBe(false);
  expect(sameJson([1, 2], [2, 1])).toBe(false);
  expect(sameJson({ 0: 1 }, [1])).toBe(false);
  expect(sameJson({ a: "1" }, { a: 1 })).toBe(false);
});
