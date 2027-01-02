import { expect, test } from "vitest";

import { jsonText } from "../../src/format/json-text.js";

test("a value as text is indented a level for each depth", () => {
  expect(jsonText({ a: [1, null], b: "x" })).toBe(
    ["{", '  "a": [', "    1,", "    null", "  ],", '  "b": "x"', "}"].join("\n"),
  );
});
