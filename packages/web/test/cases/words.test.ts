import { expect, test } from "vitest";

import { draftMark } from "../../src/cases/words.js";

test("a case only the draft has is new, one Published has with another text is changed, and any other is neither", () => {
  const draft = new Map([
    ["new.json", "{}"],
    ["both.json", "{}"],
    ["same.json", "{}"],
  ]);
  const published = { "both.json": "", "same.json": "{}", "published.json": "{}" };
  const paths = ["new.json", "both.json", "same.json", "published.json"];
  expect(paths.map(path => draftMark(path, draft, published))).toEqual(["new", "changed", undefined, undefined]);
});
