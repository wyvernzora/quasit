import { expect, test } from "vitest";

import { jsonLines, maxDepth } from "../../src/format/json-lines.js";

test("a value the capture policy hid is marked in its place, while a recorded null stays null", () => {
  const value = { message: null, order: { ref: null, id: 7 }, nothing: null, tags: ["a", null] };
  const lines = jsonLines(value, [["message"], ["order", "ref"], ["tags", "1"]]);
  expect(lines.map(line => [line.key + line.value + line.comma, line.redacted])).toEqual([
    ["{", false],
    ['"message": ,', true],
    ['"order": {', false],
    ['"ref": ,', true],
    ['"id": 7', false],
    ["},", false],
    ['"nothing": null,', false],
    ['"tags": [', false],
    ['"a",', false],
    ["", true],
    ["]", false],
    ["}", false],
  ]);
});

test("a value nested thousands deep prints down to the fixed depth and marks where it stops", () => {
  let value: unknown = { leaf: true };
  for (let depth = 0; depth < 20_000; depth++) {
    value = { next: value };
  }
  const lines = jsonLines(value);
  expect(maxDepth).toBe(100);
  expect(lines).toHaveLength(2 * maxDepth + 1);
  expect(lines.filter(line => line.deep)).toEqual([
    { depth: 100, key: '"next": ', value: "{…}", comma: "", empty: false, redacted: false, deep: true },
  ]);
  expect(jsonLines([[[]]]).some(line => line.deep)).toBe(false);
});
