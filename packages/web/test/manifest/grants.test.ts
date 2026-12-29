import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, expect, test } from "vitest";

import { filesystemCatalog, parseOverlay } from "@quasit/catalog";

import { grantRemovals } from "../../src/manifest/grants.js";

const formats = {
  plain: { file: "task.txt", prepare: () => () => ({ version: 1 as const, payload: {} }) },
};
let root = "";

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "quasit-web-grants-"));
  await mkdir(join(root, "tasks"));
});

afterAll(() => rm(root, { recursive: true }));

/** The manifest the server's catalog reads in a `task.yaml`. */
async function manifestIn(source: string) {
  const overlay = parseOverlay({ "tasks/a/task.yaml": source, "tasks/a/task.txt": "text" }, formats);
  const { tasks } = await filesystemCatalog(formats, root).overlaid(overlay);
  const manifest = tasks.get("a")?.manifest;
  if (manifest === undefined) {
    throw new Error("The catalog reads no task");
  }
  return manifest;
}

/** The text without a grant, once the catalog reads it as the file with exactly that grant gone. */
async function without(source: string, alias: string) {
  const answer = grantRemovals(source)?.get(alias);
  if (answer === undefined || !("text" in answer)) {
    throw new Error(answer?.refusal ?? "No grant " + alias);
  }
  const { tools = [], ...rest } = await manifestIn(source);
  const left = tools.filter(tool => tool.alias !== alias);
  expect(left).toHaveLength(tools.length - 1);
  expect(await manifestIn(answer.text)).toEqual(left.length > 0 ? { ...rest, tools: left } : rest);
  return answer.text;
}

const crlf = (text: string) => text.replaceAll("\n", "\r\n");

const before =
  "# The task's manifest.\n\ndescription:   'Route' # kept\ndriver: plain\ninput: {type: object}\noutput: { type: object }\n";
const after = "\n# Short.\nlimits: { timeoutMs: 5 }\n";
const key = "tools: # what it may call\n";
/** A file whose `tools` holds `entries`, among comments, blank lines and quotes. */
const file = (entries: string) => before + key + entries + after;

const first = "  - alias: one\n    target: set/one\n";
const middle =
  "  - alias: two\n    target: zendesk/two\n    revision: abc\n    with:\n      text: |\n        One.\n\n        # Two.\n    expected:\n      input: { type: object }\n      output:\n        type: object\n";
const flow = "  - { alias: three, target: zendesk/three }\n";
const last = "  -\n    target: set/four\n    alias: four\n";
const all = first + middle + flow + last;

test.each([
  ["the first", "one", all, middle + flow + last],
  ["a middle one with `with`, `revision` and `expected`", "two", all, first + flow + last],
  ["a middle one in flow style", "three", all, first + middle + last],
  ["the last, whose dash has a line of its own", "four", all, first + middle + flow],
  ["one of two with the same target", "again", first + "  - { alias: again, target: set/one }\n", first],
  ["one with a comment above it", "three", first + "  # Why.\n  # Really.\n" + flow, first],
  ["one with a comment beside it", "one", first.replace("one\n", "one # why\n") + flow, flow],
  ["one with a comment under it, as deep as its keys", "one", first + "\n    # revision: x\n" + flow, flow],
  ["one before another's comment", "one", first + "  # Why.\n" + flow, "  # Why.\n" + flow],
  ["one under a comment that a blank line sets apart", "one", "  # All.\n\n" + first + flow, "  # All.\n\n" + flow],
  ["one under a comment indented less", "one", " # All.\n" + first + flow, " # All.\n" + flow],
  ["the last before a comment indented less", "three", first + flow + " # After.\n", first + " # After.\n"],
  ["the last before a comment at its dash", "three", first + flow + "  # After.\n", first + "  # After.\n"],
  ["one between blank lines", "one", flow + "\n" + first + "\n" + last, flow + "\n\n" + last],
])("%s of several is taken out with its lines alone", async (_, alias, entries, rest) => {
  expect(await without(file(entries), alias)).toBe(file(rest));
  expect(await without(crlf(file(entries)), alias)).toBe(crlf(file(rest)));
});

test("an entry whose dash is no deeper than `tools` is taken out, and what follows the list stays", async () => {
  const entries = "# Why.\n- alias: one\n  target: set/one\n";
  const other = "- { alias: two, target: set/two }\n# After.\n";
  expect(await without(file(entries + other), "one")).toBe(file(other));
  expect(await without(file(entries + other), "two")).toBe(file(entries + "# After.\n"));
  expect(await without(file(entries), "one")).toBe(before + after);
});

test.each([
  ["as a block mapping", first],
  ["in flow style", "  - { alias: one, target: set/one }\n"],
  ["under a comment of its own", "  # Why.\n" + first],
])("the only grant, written %s, takes `tools` with it", async (_, entry) => {
  expect(await without(file(entry), "one")).toBe(before + after);
  expect(await without(crlf(file(entry)), "one")).toBe(crlf(before + after));
  expect(await without(before + key + entry, "one")).toBe(before);
  expect(await without(before + key + entry.trimEnd(), "one")).toBe(before.trimEnd());
});

test("a file that ends in its last grant keeps its last line break or the lack of it", async () => {
  const source = before + key + first + flow;
  expect(await without(source, "three")).toBe(before + key + first);
  expect(await without(source.trimEnd(), "three")).toBe((before + key + first).trimEnd());
  expect(await without(source.trimEnd(), "one")).toBe((before + key + flow).trimEnd());
});

const refusal = "Remove this grant in the text of task.yaml, in the Code tab.";
const refused = (source: string, alias: string) => {
  expect(grantRemovals(source)?.get(alias)).toMatchObject({ refusal });
};

test("a grant of a list in flow style is refused", () => {
  refused(before + "tools: [{ alias: one, target: set/one }]\n", "one");
  refused(before + "tools:\n  [\n    { alias: one, target: set/one },\n  ]\n", "one");
});

test("grants with one alias cannot be told apart, and are refused while the others are not", () => {
  refused(file(first + first + flow), "one");
  expect(grantRemovals(file(first + first + flow))?.get("three")).toEqual({
    text: file(first + first),
    target: "zendesk/three",
  });
});

test.each([
  ["whose `tools` is the file's one flow mapping's", "{ driver: a, tools: [{ alias: one }] }\n", "one"],
  ["under a key with a mark of its own", "driver: a\n? tools\n:\n  - alias: one\n", "one"],
  ["whose comment would join the text above it", "model: |\n  a\ntools:\n  # All.\n\n  - alias: one\n", "one"],
])("a grant %s is refused, since the rest of the file would not read as it did", (_, source, alias) => {
  refused(source, alias);
});

test("a file without `tools` holds no grants, and one that cannot be read has none to tell", () => {
  expect(grantRemovals(before)).toEqual(new Map());
  for (const source of ["tools: [", "- alias: one\n", "", "tools:\n", "tools: { alias: one }\n"]) {
    expect(grantRemovals(source)).toBeUndefined();
  }
});
