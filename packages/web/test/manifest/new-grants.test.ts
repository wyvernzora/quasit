import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, expect, test } from "vitest";

import { filesystemCatalog, parseOverlay } from "@quasit/catalog";

import { addGrants, grantsIn, type NewGrant } from "../../src/manifest/new-grants.js";

const formats = {
  plain: { file: "task.txt", prepare: () => () => ({ version: 1 as const, payload: {} }) },
};
let root = "";

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "quasit-web-new-grants-"));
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

/** The text with the grants, once the catalog reads it as the file `held` with exactly those added at the end. */
async function added(source: string, grants: readonly NewGrant[], held = source) {
  const answer = addGrants(source, grants);
  if ("refusal" in answer) {
    throw new Error(answer.refusal);
  }
  const manifest = await manifestIn(held);
  expect(await manifestIn(answer.text)).toEqual({ ...manifest, tools: [...(manifest.tools ?? []), ...grants] });
  return answer.text;
}

const crlf = (text: string) => text.replaceAll("\n", "\r\n");

const head =
  "# The task's manifest.\n\ndescription:   'Route' # kept\ndriver: plain\ninput: {type: object}\noutput: { type: object }\n";
const tail = "\n# Short.\nlimits: { timeoutMs: 5 }\n";
const key = "tools: # what it may call\n";

const find: NewGrant = { alias: "find", target: "crm/find" };
const note: NewGrant = { alias: "set-2", target: "kv/set", with: { namespace: "triage" } };

/** The lines of `find` and `note` at an indent. */
const lines = (indent: number) =>
  ["- alias: find", "  target: crm/find", "- alias: set-2", "  target: kv/set", "  with:", "    namespace: triage"]
    .map(line => " ".repeat(indent) + line + "\n")
    .join("");
const findAt = (indent: number) => lines(indent).split("\n").slice(0, 2).join("\n") + "\n";

const block = "  - alias: one\n    target: set/one\n";
const flow = "  - { alias: two, target: set/two }\n";

test.each([
  ["of block entries", 2, block],
  ["of flow mappings", 2, flow],
  ["of both, among comments and blank lines", 2, "  # Why.\n" + block + "\n" + flow],
  ["indented by none", 0, "- alias: one\n  target: set/one\n"],
  ["indented by four", 4, "    - alias: one\n      target: set/one\n"],
  ["whose last dash has a line of its own", 2, "  -\n    target: set/one\n    alias: one\n"],
  ["whose last entry has a comment beside it", 2, block.trimEnd() + " # why\n"],
  ["whose last entry has a comment under it, as deep as its keys", 2, block + "    # revision: x\n"],
  [
    "whose last entry pins a text of several lines",
    2,
    block + "    with:\n      text: |\n        One.\n\n        # Two.\n",
  ],
])("grants go after the last entry of a list %s, at its indent", async (_, indent, entries) => {
  for (const [before, after] of [
    [head, tail],
    ["", head + tail],
    [head, ""],
  ] as const) {
    const file = (held: string) => before + key + held + after;
    const wanted = file(entries + lines(indent));
    expect(await added(file(entries), [find, note])).toBe(wanted);
    expect(await added(crlf(file(entries)), [find, note])).toBe(crlf(wanted));
  }
  expect(await added(head + key + entries, [find])).toBe(head + key + entries + findAt(indent));
});

test.each([
  ["at the dash's indent", "  # After.\n"],
  ["indented less", " # After.\n"],
  ["at the start of the line", "# After.\n"],
  ["past a blank line", "\n  # After.\n"],
])("a comment %s after the last entry stays after the new ones", async (_, comment) => {
  const file = (entries: string) => head + key + entries + comment + tail;
  expect(await added(file(block), [find, note])).toBe(file(block + lines(2)));
});

test("a file that ends without a line break ends without one", async () => {
  expect(await added((head + key + block).trimEnd(), [find])).toBe((head + key + block + findAt(2)).trimEnd());
  expect(await added(head.trimEnd(), [find])).toBe((head + "tools:\n" + findAt(2)).trimEnd());
});

test("a file without `tools` gets it at its end", async () => {
  expect(await added(head + tail, [find, note])).toBe(head + tail + "tools:\n" + lines(2));
  expect(await added(crlf(head + tail), [find])).toBe(crlf(head + tail + "tools:\n" + findAt(2)));
});

test.each([
  ["nothing", "tools:\n", "tools:\n"],
  ["a comment alone", "tools: # none\n", "tools: # none\n"],
  ["an empty list", "tools: []\n", "tools:\n"],
  ["an empty list with a comment", "tools: [ ] # none\n", "tools: # none\n"],
  ["an empty list on the next line", "tools: # none\n  []\n", "tools: # none\n"],
])("`tools` with %s becomes a block list", async (_, empty, opened) => {
  // The catalog reads no manifest whose `tools` holds nothing.
  const bare = head + tail;
  expect(await added(head + empty + tail, [find, note], bare)).toBe(head + opened + lines(2) + tail);
  expect(await added(crlf(head + empty + tail), [find], bare)).toBe(crlf(head + opened + findAt(2) + tail));
  expect(await added((head + empty).trimEnd(), [find], head)).toBe((head + opened + findAt(2)).trimEnd());
});

test("a name that YAML reads as something else is quoted, and no other", async () => {
  const names = ["123", "true", "null", "1e3", "-", "0x1f", "1-2", "no", "a_b"];
  const text = await added(
    head,
    names.map(name => ({ alias: name, target: "crm/" + name })),
  );
  const aliases = [...text.matchAll(/- alias: (.*)/g)].map(([, alias]) => alias);
  expect(aliases).toEqual(['"123"', '"true"', '"null"', '"1e3"', '"-"', '"0x1f"', "1-2", "no", "a_b"]);
  const spaced = { alias: "set", target: "123", with: { namespace: "a: b # " + "long ".repeat(40) } };
  expect(await added(head, [spaced])).toContain('target: "123"\n');
});

const refusal = "Make this grant in the text of task.yaml, in the Code tab.";

test.each([
  ["whose `tools` is a list in flow style", head + "tools: [{ alias: one, target: set/one }]\n"],
  ["whose empty list holds a comment", head + "tools: [\n  # none\n  ]\n"],
  ["whose `tools` is no list", head + "tools: none\n"],
  ["whose `tools` is spelled null", head + "tools: null\n"],
  ["that is one flow mapping", "{ driver: plain, tools: [] }\n"],
  ["that is one flow mapping without `tools`", "{ driver: plain }\n"],
  ["whose keys are all indented", "  driver: plain\n"],
  ["that ends in an end mark", head + "...\n"],
  ["whose last entry ends in blank lines it keeps", head + key + block + "    with:\n      text: |+\n        a\n\n"],
  ["that does not parse", "tools: ["],
  ["that is a list", "- alias: one\n"],
  ["that holds nothing", ""],
])("a file %s is refused, since it takes no entries as they would be written", (_, source) => {
  expect(addGrants(source, [find])).toEqual({ refusal });
});

test("the grants a file holds are told by alias and target, and nothing of a file whose grants cannot be read", () => {
  const held = grantsIn(head + key + block + flow + "  - { alias: odd }\n  - text\n");
  expect(held?.map(({ alias, target }) => [alias, target])).toEqual([
    ["one", "set/one"],
    ["two", "set/two"],
  ]);
  expect([head, "tools:\n"].map(grantsIn)).toEqual([[], []]);
  expect(["tools: { alias: one }\n", "tools: [", ""].map(grantsIn)).toEqual([undefined, undefined, undefined]);
});
