import { expect, test } from "vitest";

import { entries, hiddenAt, openLimit, scalarText, size, startsOpen, summary } from "../src/json-tree.js";

test("an empty value and a scalar are shown in one piece, literally as JSON", () => {
  for (const value of ["", null, {}, [], 0, true, "text"]) expect(entries(value)).toBeUndefined();
  expect(["", null, {}, [], 1.5, "a\nb"].map(scalarText)).toEqual(['""', "null", "{}", "[]", "1.5", '"a\\nb"']);
});

test("arrays and objects open into their entries, by index and by key", () => {
  expect(entries(["a", "b"])).toEqual([
    ["0", "a"],
    ["1", "b"],
  ]);
  expect(entries({ id: 1, tags: [] })).toEqual([
    ["id", 1],
    ["tags", []],
  ]);
  expect([summary([1], 1), summary({ a: 1, b: 2 }, 2)]).toEqual(["[ 1 item ]", "{ 2 keys }"]);
});

test("a large or deep container starts collapsed", () => {
  expect(startsOpen(0, openLimit)).toBe(true);
  expect(startsOpen(0, openLimit + 1)).toBe(false);
  expect(startsOpen(2, 1)).toBe(true);
  expect(startsOpen(3, 1)).toBe(false);
});

test("a path the capture policy hid is found exactly, not by its prefix", () => {
  const hidden = [["message"], ["items", "0", "note"]];
  expect(hiddenAt(hidden, ["message"])).toBe(true);
  expect(hiddenAt(hidden, ["items", "0", "note"])).toBe(true);
  expect(hiddenAt(hidden, ["items", "0"])).toBe(false);
  expect(hiddenAt(hidden, ["message", "x"])).toBe(false);
  expect(hiddenAt([], [])).toBe(false);
});

test("a container's size is counted without reading its entries, and a value shown in one piece has none", () => {
  expect([size([1, 2]), size({ a: 1 }), size(Array.from({ length: 50_000 }))]).toEqual([2, 1, 50_000]);
  for (const value of [[], {}, null, "", 0, "text"]) expect(size(value)).toBeUndefined();
});
