import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, expect, test } from "vitest";
import { parse } from "yaml";

import { filesystemCatalog, parseOverlay } from "@quasit/catalog";

import { contractOf, schemaProblem, type SchemaKey, setSchema } from "../../src/manifest/contract.js";

const formats = {
  plain: { file: "task.txt", prepare: () => () => ({ version: 1 as const, payload: {} }) },
};
let root = "";

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "quasit-web-contract-"));
  await mkdir(join(root, "tasks"));
});

afterAll(() => rm(root, { recursive: true }));

/** The manifest the server's catalog reads in a `task.yaml`. */
async function manifestIn(source: string) {
  const overlay = parseOverlay({ "tasks/a/task.yaml": source, "tasks/a/task.txt": "text" }, formats);
  const { tasks } = await filesystemCatalog(formats, root).overlaid(overlay);
  return tasks.get("a")?.manifest;
}

/** The text after the edit, once the catalog reads it as the file with exactly that schema changed. */
async function edited(source: string, key: SchemaKey, schema: string, published = source) {
  const answer = setSchema(source, published, key, schema);
  if (!("text" in answer)) {
    throw new Error(answer.refusal);
  }
  expect(await manifestIn(answer.text)).toEqual({ ...(await manifestIn(source)), [key]: parse(schema) as unknown });
  return answer.text;
}

const shown = (source: string, key: SchemaKey) => {
  const contract = contractOf(source);
  return typeof contract === "object" && "schemas" in contract ? contract.schemas[key] : contract;
};

const crlf = (text: string) => text.replaceAll("\n", "\r\n");

const before = "# The task's manifest.\n\ndescription:   'Route' # kept\ndriver: plain\n\n# What it takes.\n";
const between = "\n# What it returns.\n";
const output = "output:\n    type:   object # any\n";
const after = "\n# Short.\nlimits: { timeoutMs: 5 }\n";
/** A file whose input is written `input`, from its colon on, among comments, blank lines and quotes. */
const file = (input: string) => before + "input:" + input + between + output + after;

const schema = "type: object\nproperties:\n  subject: { type: string }";
const below = "\n  type: object\n  properties:\n    subject: { type: string }\n";

test.each([
  ["on the lines below its key", "\n  type: object\n", "type: object", below],
  ["beside a comment on its key's line", " # why\n  type: object\n", "type: object", " # why" + below],
  [
    "with comments of its own",
    "\n  # First.\n  type: object # any\n\n  # Last.\n",
    "# First.\ntype: object # any\n\n# Last.",
    below,
  ],
  [
    "indented by four",
    "\n    type: object\n    properties: {}\n",
    "type: object\nproperties: {}",
    below.replaceAll("\n ", "\n   ").replace("       subject", "      subject"),
  ],
  [
    "with a block scalar inside",
    "\n  type: object\n  description: |\n    One.\n\n      Two.\n",
    "type: object\ndescription: |\n  One.\n\n    Two.",
    below,
  ],
  ["under an anchor", " &in\n  type: object\n", "type: object", " &in" + below],
  ["in flow style", " { type: object }\n", "{ type: object }", below],
  ["in flow style with a comment", " {type: object} # why\n", "{type: object}", " # why" + below],
  ["in flow style under an anchor", " &in {type: object}\n", "{type: object}", " &in" + below],
  ["in flow style on the line below", "\n  {type: object}\n", "{type: object}", below],
  ["in flow style over lines", " {\n    type: object\n  }\n", "{\n  type: object\n}", below],
])(
  "a schema %s is shown without its indentation and replaced, and typed back is as it was",
  async (_, old, text, now) => {
    for (const ended of [(lf: string) => lf, crlf]) {
      const source = ended(file(old));
      expect(shown(source, "input")).toBe(text);
      const changed = await edited(source, "input", schema);
      expect(changed).toBe(ended(file(now)));
      expect(shown(changed, "input")).toBe(schema);
      expect(await edited(changed, "input", text, source)).toBe(source);
    }
  },
);

test("a comment less indented than a schema that is indented by four is no part of it", () => {
  expect(shown("input:\n    type: object\n  # next\noutput: { type: object }\n", "input")).toBe("type: object");
});

const indented = (text: string, by: number) => text.replaceAll(/^/gm, " ".repeat(by));

test.each([
  ["a mapping that ends in a comment", "type: object\nproperties:\n  a: { type: string }\n  # b: {}", 2],
  [
    "a list that ends in a comment",
    "type: object\nproperties:\n  a:\n    type: string\n    enum:\n    - b\n    # - c",
    2,
  ],
  ["a schema indented by four", "type: object\nproperties:\n  a: {}\n  # b: {}\n# c", 4],
])("a comment above the next key is no part of %s", async (_, text, by) => {
  for (const [key, start, end] of [
    ["input", before + "input:\n", "\n" + between + output],
    ["output", before + "input:" + below + "output:\n", "\n\n # Short.\nlimits:\n  timeoutMs: 5\n"],
  ] as const) {
    const holding = (schema: string) => start + indented(schema, by) + end;
    const source = holding(text);
    expect(shown(source, key)).toBe(text);
    const more = await edited(source, key, text + "\n# more");
    expect(more).toBe(holding(text + "\n# more"));
    expect(await edited(more, key, text, source)).toBe(source);
    const cut = await edited(source, key, "type: object");
    expect(cut).toBe(holding("type: object"));
    expect(await edited(cut, key, text, source)).toBe(source);
  }
});

test("a flow mapping stays beside its key, before the comment there, and one with more to it goes below", async () => {
  const source = file(" { type: object } # why\n");
  expect(await edited(source, "input", "{ type: object, properties: {} }")).toBe(
    file(" { type: object, properties: {} } # why\n"),
  );
  expect(await edited(source, "input", "{\n  type: object\n}")).toBe(file(" {\n    type: object\n  } # why\n"));
  expect(await edited(source, "input", "{ type: object } # new")).toBe(file(" # why\n  { type: object } # new\n"));
});

test.each([
  ["with a final line break", "\n"],
  ["without a final line break", ""],
])("the output is replaced at the end of a file %s", async (_, end) => {
  const source = before + "input:" + below + "output:\n  type: object" + end;
  const changed = await edited(source, "output", schema);
  expect(changed).toBe(source.replace("output:\n  type: object" + end, "output:" + below.trimEnd() + end));
  expect(await edited(changed, "output", "type: object", source)).toBe(source);
});

test("an output before the input is replaced, and the input stays as it is", async () => {
  const source = before + output + between + "input:" + below + after;
  expect(shown(source, "output")).toBe("type:   object # any");
  expect(await edited(source, "output", "type: object")).toBe(source.replace("type:   object # any", "type: object"));
});

test("an indentation around the text and blank lines after it are left out", async () => {
  expect(await edited(file(below), "input", "  type: object\n  title: a\n \n\n")).toBe(
    file("\n  type: object\n  title: a\n"),
  );
});

test("a blank line inside the text gets no indentation", async () => {
  expect(await edited(file(below), "input", "type: object\n\ntitle: a")).toBe(file("\n  type: object\n\n  title: a\n"));
});

test("a text the file shows already changes nothing, however its lines are indented there", () => {
  const source = file("\n  type: object\n # odd\n  title: a\n");
  expect(shown(source, "input")).toBe("type: object\n# odd\ntitle: a");
  expect(setSchema(source, undefined, "input", "type: object\n# odd\ntitle: a\n")).toEqual({ text: source });
});

test("a schema that ends Published's file without a line break keeps the one it has before a comment", async () => {
  const published = before + "input:" + below + "output:\n  type: object";
  const source = published + "\n  title: a\n# End.\n";
  expect(await edited(source, "output", "type: object", published)).toBe(published + "\n# End.\n");
});

test("a flow schema that ends Published's file without a line break keeps the one it has before a comment", async () => {
  const published = before + "output: { type: object }\ninput: { type: object } # end";
  const source = published.replace(/{ type: object } # end$/, "{ type: object, title: a } # end\n# keep\n");
  expect(await edited(source, "input", "{ type: object }", published)).toBe(published + "\n# keep\n");
});

test("a schema as Published has it leaves a comment beside its key that Published does not have", async () => {
  const source = file(" # new\n  type: object\n  title: a\n");
  expect(await edited(source, "input", "{type: object}", file(" {type: object} # old\n"))).toBe(
    file(" # new\n  {type: object}\n"),
  );
});

test("a key without a schema shows none and gets one below it, and a missing key gets one at the end", () => {
  const rest = "driver: plain\n";
  expect(contractOf("input: # why\n" + rest)).toEqual({ schemas: { input: "", output: "" } });
  expect(setSchema("input: # why\n" + rest, undefined, "input", "a: 1")).toEqual({
    text: "input: # why\n  a: 1\n" + rest,
  });
  expect(setSchema(rest, undefined, "output", "a: 1")).toEqual({ text: rest + "output:\n  a: 1\n" });
  expect(setSchema("driver: plain", undefined, "output", "a: 1")).toEqual({ text: "driver: plain\noutput:\n  a: 1" });
});

test("a space before a key's colon stays", () => {
  expect(setSchema("input : {}\n", undefined, "input", "a: 1")).toEqual({ text: "input :\n  a: 1\n" });
});

test.each([
  ["a word", " text\n", "text"],
  ["a text in a block", " |\n  text\n", "|\ntext"],
  ["null", " null # none\n", "null"],
  ["a list as deep as its key", "\n- a\n", "- a"],
])("a key that holds %s shows it and can be given a schema", (_, old, text) => {
  expect(shown(file(old), "input")).toBe(text);
  const answer = setSchema(file(old), undefined, "input", "type: object");
  const now = "\n  type: object\n";
  expect(answer).toEqual({ text: file(old.includes("#") ? " # none" + now : now) });
});

const code = "This task.yaml has no input and output that can be changed here. Edit it in the Code tab.";

test.each([
  ["a file that is a flow mapping", "{ input: { type: object } }\n"],
  ["a key written apart from its colon", "? input\n: type: object\n"],
  ["a text that would not read alone as it does in the file", "input: |\n  ---\n"],
])("%s is refused, in words that lead to the Code tab", (_, source) => {
  expect(contractOf(source)).toEqual({ refusal: code });
  expect(setSchema(source, undefined, "input", "a: 1")).toEqual({ refusal: code });
});

test.each([["input: ["], ["input: &a {}\noutput: *a\n"], ["- input\n"], [""]])("%j is no manifest to read", source => {
  expect(contractOf(source)).toBe("unread");
});

test.each([
  ["has an alias", "a: &a {}\nb: *a"],
  ["is a document with its marker", "---\na: 1"],
  ["ends in blank lines that are part of it", "a: |+\n  b\n\n"],
])("a schema that %s is refused", (_, text) => {
  expect(schemaProblem(text)).toBeUndefined();
  expect(setSchema(file(below), undefined, "input", text)).toEqual({
    refusal: "This cannot stand in task.yaml as it is written.",
  });
});

test.each([
  ["type: object\nproperties: [", 2],
  ["a: 1\na: 2", 2],
  ["type: object\n  title: a", 2],
  ["a: 1\nb: 2\n  c: 3\nd: [", 3],
  ["a: 1\na: 2\nb: 3\n  c: 4", 2],
  ["input: [\n", 1],
  ["a: 1\nb: [\n\n", 2],
  ["a: 1\n\u00a0\nb: 2\n", 2],
  ["a: !b c", 1],
  ["", "empty"],
  ["# later\n", "empty"],
  ["type", "mapping"],
  ["- a", "mapping"],
  ["{}", undefined],
  ["type: strin", undefined],
])("the problem of %j as a schema is %j", (text, problem) => {
  expect(schemaProblem(text)).toBe(problem);
});
