import { expect, test } from "vitest";

import { jsonLines, maxDepth, payloadShown } from "../../src/format/json-lines.js";

test("a value prints one scalar a line, nested a level deeper, empty ones as brackets", () => {
  const lines = jsonLines({ id: "T-1", tags: ["a"], meta: {}, note: "" });
  expect(lines.map(line => [line.depth, line.key + line.value + line.comma])).toEqual([
    [0, "{"],
    [1, '"id": "T-1",'],
    [1, '"tags": ['],
    [2, '"a"'],
    [1, "],"],
    [1, '"meta": {},'],
    [1, '"note": ""'],
    [0, "}"],
  ]);
  expect(lines.filter(line => line.empty).map(line => line.key)).toEqual(['"note": ']);
  expect(jsonLines(undefined).map(line => line.value)).toEqual(["null"]);
});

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

test("a payload shows its value, a value hidden whole as marked, or that nothing was recorded", () => {
  expect(payloadShown({ value: null })).toEqual({ value: null, redacted: [] });
  expect(payloadShown({ value: { a: null }, redactedPaths: [["a"]] })).toEqual({
    value: { a: null },
    redacted: [["a"]],
  });
  expect(payloadShown({ redacted: true })).toEqual({ value: null, redacted: [[]] });
  expect(jsonLines(null, [[]]).map(line => [line.value, line.redacted])).toEqual([["", true]]);
  expect(payloadShown(undefined)).toEqual({ none: "Nothing was recorded." });
  expect(payloadShown({})).toEqual({ none: "Nothing was recorded." });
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
