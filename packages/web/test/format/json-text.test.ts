import { expect, test } from "vitest";

import { jsonText } from "../../src/format/json-text.js";

test("a value as text is indented a level for each depth, with what the capture policy hid marked", () => {
  expect(jsonText({ a: [1, null], b: "x" }, [["a", "1"]])).toBe(
    ["{", '  "a": [', "    1,", "    redacted", "  ],", '  "b": "x"', "}"].join("\n"),
  );
  expect(jsonText(null, [[]])).toBe("redacted");
});
