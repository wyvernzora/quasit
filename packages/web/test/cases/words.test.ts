import { expect, test } from "vitest";

import { draftMark, gotText } from "../../src/cases/words.js";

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

test("a failed case got its output in brief, its error after the call that failed, or why no run was judged", () => {
  expect(gotText({ output: { group: "support" } })).toBe('group: "support"');
  expect(gotText({ output: undefined })).toBe("no output");
  expect(gotText({ error: "failed", target: "kv/get" })).toBe("failed after kv/get failed");
  expect(gotText({ error: "timeout", target: undefined })).toBe("timeout");
  expect(gotText({ reason: "The server refused this: limit" })).toBe("The server refused this: limit");
});
