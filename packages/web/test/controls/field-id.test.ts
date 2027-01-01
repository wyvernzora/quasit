import { expect, test } from "vitest";

import { fieldId } from "../../src/controls/field-id.js";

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
