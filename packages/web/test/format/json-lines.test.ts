import { expect, test } from "vitest";

import { jsonLines, maxDepth } from "../../src/format/json-lines.js";

test("each entry has a line with its key, and a comma unless it is the last", () => {
  const value = { message: null, order: { ref: null, id: 7 }, tags: ["a", null] };
  expect(jsonLines(value).map(line => line.key + line.value + line.comma)).toEqual([
    "{",
    '"message": null,',
    '"order": {',
    '"ref": null,',
    '"id": 7',
    "},",
    '"tags": [',
    '"a",',
    "null",
    "]",
    "}",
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
    { depth: 100, key: '"next": ', value: "{…}", comma: "", empty: false, deep: true },
  ]);
  expect(jsonLines([[[]]]).some(line => line.deep)).toBe(false);
});
