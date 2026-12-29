import { expect, test } from "vitest";

import { textBefore } from "../../../src/task/manifest/change.js";

test("a field's next keystroke changes the text from before its first, unless the file or the field is another", () => {
  const last = { key: "maxDepth", before: "first", after: "last" } as const;
  expect(textBefore(last, "maxDepth", "last")).toBe("first");
  expect(textBefore(last, "maxDepth", "changed elsewhere")).toBe("changed elsewhere");
  expect(textBefore(last, "timeoutMs", "last")).toBe("last");
  expect(textBefore(undefined, "timeoutMs", "last")).toBe("last");
});
