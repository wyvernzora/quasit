import { expect, test } from "vitest";

import { paint } from "../../src/code/paint.js";

const kinds = (line: string, path: string) => paint(line, path).map(token => [token.kind, token.text]);

test("TypeScript colours keywords, strings, numbers and comments, and the rest is plain", () => {
  expect(kinds('const n = await get("x", 2); // go', "index.ts")).toEqual([
    ["keyword", "const"],
    ["text", " n = "],
    ["keyword", "await"],
    ["text", " get("],
    ["string", '"x"'],
    ["text", ", "],
    ["number", "2"],
    ["text", "); "],
    ["comment", "// go"],
  ]);
});

test("a prompt colours its placeholders and a list item's leading word", () => {
  expect(kinds("- urgency: from {{ticket}}", "prompt.md")).toEqual([
    ["keyword", "- urgency"],
    ["text", ": from "],
    ["key", "{{ticket}}"],
  ]);
});
