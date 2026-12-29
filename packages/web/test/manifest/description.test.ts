import { expect, test } from "vitest";
import { parseDocument } from "yaml";

import { descriptionOf, setDescription } from "../../src/manifest/description.js";

const read = (source: string) => {
  const document = parseDocument(source, { schema: "core" });
  expect(document.errors).toEqual([]);
  return document.toJS() as Record<string, unknown>;
};

/** The text after the edit, once it reads back as the description and as everything else the file held. */
function edited(source: string, description: string) {
  const answer = setDescription(source, description);
  if (!("text" in answer)) {
    throw new Error(answer.refusal);
  }
  expect(read(answer.text)).toEqual({ ...read(source), description });
  return answer.text;
}

const before = "# The task's manifest.\n\ndriver:   typescript # kept\n";
const after =
  '\n# Quoted on purpose.\nmodel: \'a "b"\'\n\n\ninput: {type: object,   properties: {}}\noutput:\n    type: "object"';

/** A file whose description is written `spelling`, among comments, blank lines and quotes, without a final newline. */
const file = (spelling: string) => before + "description: " + spelling + "\n" + after;

test.each([
  ["plain", "Old words", "New words"],
  ["plain over two lines", "Old words\n  that go on", "New words"],
  ["plain with a comment on its line", "Old words   # why", "New words   # why"],
  ["single-quoted", "'Old words'  # why", "'New words'  # why"],
  ["double-quoted", '"Old words" # why', '"New words" # why'],
  ["double-quoted over two lines", '"Old words\n  that go on"', '"New words"'],
  ["literal", "|\n  Old words\n  that go on", "New words"],
  ["literal with a comment on its line", "|- # why\n  Old words", "New words # why"],
  ["literal with a line separator in its comment", "|- # a\u2028b\n  Old words", "New words # a\u2028b"],
  ["tagged", "!!str Old words", "!!str New words"],
  ["folded", ">\n  Old words\n\n  that go on", "New words"],
  ["folded, indented and kept to its end", ">2+\n    Old words\n\n", "New words\n\n"],
])("only the scalar of a %s description changes", (_, old, now) => {
  expect(edited(file(old), "New words")).toBe(file(now));
});

test.each([
  ["a colon and space", "Route: a ticket"],
  ["a colon at its end", "Route:"],
  ["a leading #", "#1 priority"],
  ["a # after a space", "Ticket #1"],
  ["a leading -", "- item"],
  ["a leading ?", "? really"],
  ["a leading @", "@team"],
  ["a leading double quote", '"Quoted" words'],
  ["a leading single quote", "'Quoted' words"],
  ["a leading &", "&anchor"],
  ["a leading *", "*alias"],
  ["a leading !", "!tag words"],
  ["a leading |", "| words"],
  ["a leading bracket", "[a, b"],
  ["a leading tab", "\tindented"],
  ["leading spaces", "  indented"],
  ["trailing spaces", "words  "],
  ["nothing", ""],
  ["only a space", " "],
  ["a tilde", "~"],
  ["null", "null"],
  ["a number", "42"],
  ["a hexadecimal number", "0x1F"],
  ["a boolean", "true"],
  ["two lines", "one\ntwo"],
  ["what would be another key", "one\nmodel: other"],
  ["a newline at its end", "one\n"],
])("a description with %s is put in double quotes, and taking it back gives the file it was", (_, description) => {
  const source = file("Old words # why");
  const text = edited(source, description);
  expect(text).toBe(file(JSON.stringify(description) + " # why"));
  expect(edited(text, "Old words")).toBe(source);
});

test.each([
  ["a quote inside", `Say "yes" or don't`],
  ["a backslash", "C:\\tasks\\new"],
  ["a tab inside", "one\ttwo"],
  ["other scripts", "Trier les tickets reçus 票を分類する"],
  ["an emoji", "🎫 Route it 👩‍💻"],
  ["a very long line", "many words ".repeat(1000) + "end"],
])("a description with %s stays plain, and taking it back gives the file it was", (_, description) => {
  const source = file("Old words # why");
  const text = edited(source, description);
  expect(text).toBe(file(description + " # why"));
  expect(edited(text, "Old words")).toBe(source);
});

test("single quotes are kept, their own doubled, but for a text they cannot hold", () => {
  expect(edited(file("'Old words'"), "Don't: #1")).toBe(file("'Don''t: #1'"));
  expect(edited(file("'Old words'"), "one\ntwo")).toBe(file('"one\\ntwo"'));
});

test("double quotes the old description needed are dropped with the need", () => {
  expect(edited(file('"Route: a ticket"'), "Old words")).toBe(file("Old words"));
});

test("a file with CRLF line endings keeps each of them", () => {
  const crlf = (text: string) => text.replaceAll("\n", "\r\n");
  expect(edited(crlf(file("Old words # why")), "New words")).toBe(crlf(file("New words # why")));
  expect(edited(crlf(file("| # why\n  Old words\n  go on\n")), "New words")).toBe(crlf(file("New words # why\n")));
});

test.each([
  ["description: Old words", "description: New words"],
  ["description: |\n  Old words", "description: New words"],
  ["driver: x\ndescription: >-\n  Old words\n\n\n", "driver: x\ndescription: New words\n\n\n"],
  ["\uFEFFdescription: Old words\n", "\uFEFFdescription: New words\n"],
  ["---\n? description\n: Old words\n...\n", "---\n? description\n: New words\n...\n"],
])("a description at the end, after a mark or under an explicit key is changed in its place: %j", (source, text) => {
  expect(edited(source, "New words")).toBe(text);
});

test("a description in a flow mapping is quoted when its text would end it", () => {
  const source = '{ "description": Old words, driver: x }\n';
  expect(edited(source, "a, b")).toBe('{ "description": "a, b", driver: x }\n');
  expect(edited(source, "New words")).toBe('{ "description": New words, driver: x }\n');
});

test.each([
  ["text that is no YAML", "description: [", "would not read"],
  ["a key given twice", "description: a\ndescription: b\n", "would not read"],
  ["two documents", "description: a\n---\ndescription: b\n", "would not read"],
  ["a tag nobody knows elsewhere", "description: a\nmodel: !mine b\n", "would not read"],
  ["an alias elsewhere", "description: a\ninput: &a {}\noutput: *a\n", "would not read"],
  ["nothing", "", "not a mapping"],
  ["a list", "- description: a\n", "not a mapping"],
  ["a text", "description\n", "not a mapping"],
  ["no description", "driver: x\n", "no description"],
  ["a description inside another key", "input:\n  description: a\n", "no description"],
  ["a mapping as its description", "description:\n  a: b\n", "no description"],
  ["a list as its description", "description: [a]\n", "no description"],
  ["an empty description", "description:\ndriver: x\n", "no description"],
  ["a number as its description", "description: 5\n", "no description"],
  ["an anchored description", "description: &a words\n", "no description"],
  ["an alias as its description", "driver: &a x\ndescription: *a\n", "no description"],
  ["a description from a merge key", "input: &a { description: a }\n<<: *a\n", "no description"],
])("%s is refused, in words that lead to the Code tab", (_, source, why) => {
  const answer = setDescription(source, "New words");
  expect(answer).toEqual({ refusal: expect.stringContaining(why) as string });
  expect(answer).toEqual({ refusal: expect.stringContaining("Edit it in the Code tab.") as string });
  expect(descriptionOf(source)).toBeUndefined();
});
