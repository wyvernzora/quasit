import { expect, test } from "vitest";

import { type LimitKey, limitsOf, setLimit } from "../../src/manifest/limits.js";

function edited(source: string, key: LimitKey, amount: number | undefined) {
  const answer = setLimit(source, key, amount);
  return "text" in answer ? answer.text : answer.refusal;
}

const read = (source: string) => {
  const answer = limitsOf(source);
  return "limits" in answer ? [...answer.limits] : answer.refusal;
};

const crlf = (text: string) => text.replaceAll("\n", "\r\n");

const before = "# The task's manifest.\n\ndriver:   typescript # kept\n";
const after = "\n# Quoted on purpose.\nmodel: 'a'\n\ninput: {type: object,   properties: {}}";

/** A file whose `limits` hold `lines`, among comments, blank lines and quotes, without a final line break. */
const file = (lines: string) => before + "limits: # the server's are higher\n" + lines + after;

test("the limits of a file are read in its order, and none of a file without them", () => {
  expect(read(file("  maxToolCalls: 10\n  # Long.\n  timeoutMs: 3e4\n"))).toEqual([
    ["maxToolCalls", 10],
    ["timeoutMs", 30000],
  ]);
  expect(read(before)).toEqual([]);
});

test.each(["timeoutMs", "maxDepth", "maxConcurrency", "maxToolCalls", "maxModelRequests", "maxTokens", "maxBytes"])(
  "%s is a limit, which may be zero",
  key => {
    expect(read("limits:\n  " + key + ": 0\n")).toEqual([[key, 0]]);
  },
);

test.each([
  ["with a comment on its line", "  timeoutMs:   10000   # why\n", "  timeoutMs:   500   # why\n"],
  ["among others", "  maxDepth: 2\n\n  timeoutMs: 1\n # odd\n  maxBytes: 3\n", undefined],
  ["indented oddly", "       timeoutMs: 1\n       maxDepth: 2\n", undefined],
  ["under a quoted key", '  "timeoutMs": 1\n', undefined],
  ["in hexadecimal", "  timeoutMs: 0x10\n", "  timeoutMs: 500\n"],
  ["on the next line", "  timeoutMs:\n    1\n", undefined],
])("only the number of a limit %s changes", (_, lines, wanted = lines.replace(/\b1\b/, "500")) => {
  expect(edited(file(lines), "timeoutMs", 500)).toBe(file(wanted));
  expect(edited(crlf(file(lines)), "timeoutMs", 500)).toBe(crlf(file(wanted)));
});

test.each([
  ["a file", before + "model: a\n", before + "model: a\nlimits:\n  timeoutMs: 500\n"],
  ["a file without a final line break", before + after, before + after + "\nlimits:\n  timeoutMs: 500"],
  ["a file of one line", "driver: a", "driver: a\nlimits:\n  timeoutMs: 500"],
  ["a file that ends in blank lines", "driver: a\n\n\n", "driver: a\n\n\nlimits:\n  timeoutMs: 500\n"],
  ["a file that ends in a comment", "driver: a\n  # b", "driver: a\n  # b\nlimits:\n  timeoutMs: 500"],
  ["a file that ends in a block", "model: |+\n  a\n\n", "model: |+\n  a\n\nlimits:\n  timeoutMs: 500\n"],
  ["a file that ends in a block without a line break", "model: |\n  a", "model: |\n  a\nlimits:\n  timeoutMs: 500"],
  [
    "other limits, a comment after them",
    file("  maxDepth: 2 # why\n  # After.\n"),
    file("  maxDepth: 2 # why\n  timeoutMs: 500\n  # After.\n"),
  ],
  [
    "two other limits",
    file("  maxDepth: 2\n  maxBytes: 3\n"),
    file("  maxDepth: 2\n  maxBytes: 3\n  timeoutMs: 500\n"),
  ],
  ["limits indented oddly", file("     maxDepth: 2\n"), file("     maxDepth: 2\n     timeoutMs: 500\n")],
  ["limits at the end", "limits:\n  maxDepth: 2", "limits:\n  maxDepth: 2\n  timeoutMs: 500"],
])("a limit is added to %s, and taking it out gives the file it was", (_, source, text) => {
  expect(edited(source, "timeoutMs", 500)).toBe(text);
  expect(edited(text, "timeoutMs", undefined)).toBe(source);
  const added = edited(crlf(source), "timeoutMs", 500);
  // A file of one line has no line ending to follow.
  expect(added).toBe(source.includes("\n") ? crlf(text) : text);
  expect(edited(added, "timeoutMs", undefined)).toBe(crlf(source));
});

test("a limit that is taken out leaves the comments on other lines", () => {
  const lines = "  # Why so few.\n  maxDepth: 2 # why\n  # Long.\n  timeoutMs: 1\n";
  expect(edited(file(lines), "maxDepth", undefined)).toBe(file("  # Why so few.\n  # Long.\n  timeoutMs: 1\n"));
});

test("a limit whose number is on the next line is taken out with it", () => {
  expect(edited(file("  maxDepth: 2\n  timeoutMs:\n    1\n"), "timeoutMs", undefined)).toBe(file("  maxDepth: 2\n"));
});

test("the last limit takes `limits` with it, and leaves the comments between them", () => {
  expect(edited(file("  # Long.\n  timeoutMs: 1\n"), "timeoutMs", undefined)).toBe(before + "  # Long.\n" + after);
  expect(edited("driver: a\nlimits:\n  # Long.\n  timeoutMs: 1", "timeoutMs", undefined)).toBe("driver: a\n  # Long.");
});

test("a limit the file does not have is taken out by changing nothing", () => {
  expect(edited(before, "timeoutMs", undefined)).toBe(before);
});

const code = "Edit it in the Code tab.";
const noLimits = "This task.yaml has no limits that can be changed here. " + code;

test.each([
  ["text that is no YAML", "limits: [", "The server would not read this task.yaml. " + code],
  ["a key given twice", "limits:\n  maxDepth: 1\n  maxDepth: 2\n", "The server would not read this task.yaml. " + code],
  ["an alias elsewhere", "input: &a {}\noutput: *a\n", "The server would not read this task.yaml. " + code],
  ["a list", "- limits\n", "This task.yaml is not a mapping. " + code],
  ["a flow mapping", "limits: { timeoutMs: 5 }\n", noLimits],
  ["an empty flow mapping", "limits: {}\n", noLimits],
  ["limits without a value", "limits:\n", noLimits],
  ["a list of limits", "limits:\n  - timeoutMs: 5\n", noLimits],
  ["anchored limits", "limits: &a\n  timeoutMs: 5\n", noLimits],
  ["limits by an alias", "input: &a\n  timeoutMs: 5\nlimits: *a\n", noLimits],
  ["an anchored limit", "limits:\n  timeoutMs: &a 5\n", noLimits],
  ["a limit by an alias", "input: &a 5\nlimits:\n  timeoutMs: *a\n", noLimits],
  ["another key", "limits:\n  timeoutMs: 5\n  attempts: 2\n", noLimits],
  ["a limit in quotes", 'limits:\n  timeoutMs: "5"\n', noLimits],
  ["a time", "limits:\n  timeoutMs: 30s\n", noLimits],
  ["a negative limit", "limits:\n  timeoutMs: -5\n", noLimits],
  ["a fraction", "limits:\n  timeoutMs: 1.5\n", noLimits],
  ["a limit without a value", "limits:\n  timeoutMs:\n", noLimits],
  ["a limit no number holds exactly", "limits:\n  timeoutMs: 9007199254740993\n", noLimits],
])("%s is refused, in words that lead to the Code tab", (_, source, refusal) => {
  expect(limitsOf(source)).toEqual({ refusal });
  expect(setLimit(source, "timeoutMs", 1000)).toEqual({ refusal });
});

test.each([
  ["in a flow mapping", "{ driver: a }\n", 5],
  ["after the end of the document", "driver: a\n...\n", 5],
  ["whose comment would join the text above it", "model: |\n  a\nlimits:\n  # Long.\n  timeoutMs: 1\n", undefined],
])("a change %s is refused when the rest of the file would not read as it did", (_, source, amount) => {
  expect(limitsOf(source)).toHaveProperty("limits");
  expect(setLimit(source, "timeoutMs", amount)).toEqual({ refusal: noLimits });
});
