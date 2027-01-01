import { expect, test } from "vitest";

import { limitFields } from "../../../src/task/limits/fields.js";

const labels = (...args: Parameters<typeof limitFields>) => limitFields(...args).map(({ label }) => label);

test("the field of a limit just cleared stays in its place while it is kept", () => {
  expect(labels(new Map([["maxDepth", 2]]), ["maxToolCalls", "maxDepth"])).toEqual([
    "Timeout per run",
    "maxToolCalls",
    "maxDepth",
  ]);
});
