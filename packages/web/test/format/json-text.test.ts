import { expect, test } from "vitest";

import { jsonText } from "../../src/format/json-text.js";

test("a value as text is indented a level for each depth, with what the capture policy hid marked", () => {
  expect(jsonText({ a: [1, null], b: "x" }, [["a", "1"]])).toBe(
    ["{", '  "a": [', "    1,", "    redacted", "  ],", '  "b": "x"', "}"].join("\n"),
  );
  expect(jsonText(null, [[]])).toBe("redacted");
});

test("a value nested thousands deep as text stops at the fixed depth", () => {
  let value: unknown = [];
  for (let depth = 0; depth < 20_000; depth++) {
    value = { next: value };
  }
  const lines = jsonText(value).split("\n");
  expect(lines).toHaveLength(201);
  expect(lines[100]).toBe("  ".repeat(100) + '"next": {…}');
});
