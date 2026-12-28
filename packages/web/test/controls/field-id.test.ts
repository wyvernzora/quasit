import { expect, test } from "vitest";

import { errorId, fieldId } from "../../src/controls/field-id.js";

test("keys that differ have IDs that differ, and a plain key reads as itself", () => {
  const keys = [
    "input/a.b",
    "input/a_b",
    "input/a b",
    "input/a/b",
    "input_a/b",
    "input/é",
    "input/e",
    "with/q",
    "name",
  ];
  expect(new Set(keys.map(fieldId)).size).toBe(keys.length);
  expect(fieldId("name")).toBe("wf-name");
  expect(fieldId("with/lease-seconds")).toBe("wf-with_2f_lease-seconds");
  for (const key of keys) {
    expect(fieldId(key)).toMatch(/^[\w-]+$/);
  }
});

test("no field's ID is the ID of a field's error", () => {
  const keys = ["a", "a-error", "input/a", "input/a-error", "a_error", "input/a error", "with/a-"];
  const errors = new Set(keys.map(errorId));
  expect(keys.map(fieldId).filter(id => errors.has(id))).toEqual([]);
});
