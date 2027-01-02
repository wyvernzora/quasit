import { afterEach, expect, test, vi } from "vitest";

import { type Schema, servedSchema } from "../../src/json/served-schema.js";
import { jsonService } from "../../src/json/service.js";

const object = (properties: Schema, rest: Schema = {}) => ({ type: "object", properties, ...rest });

/** What is marked in a text, each with its severity and the characters that it is at. */
async function marked(schema: Schema, text: string, isPartial = false) {
  const found = await jsonService(servedSchema(schema, isPartial)).problems(text);
  return found.map(({ severity, from, to }) => severity + " " + text.slice(from, to));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test("only a text that is no JSON is an error, and what breaks the schema is a warning", async () => {
  const schema = object({ count: { type: "integer" } });
  expect(await marked(schema, '{"count": "one"}')).toEqual(['warning "one"']);
  expect(await marked(schema, '{"count": 1,}')).toEqual(["error ,"]);
  expect(await marked(schema, '{"count": 1} // one')).toEqual(["error // one"]);
  expect(await marked(schema, "")).toEqual([]);
});

test("what the server takes is not marked", async () => {
  const schema = object({ count: { type: "integer" }, day: { type: "string", format: "date" } });
  const taken = ['{"count": 1.0}', '{"count": 1e3}', '{"count": 1, "count": 2}', '{"day": "soon"}', '{"other": 1}'];
  expect(await Promise.all(taken.map(text => marked(schema, text)))).toEqual(taken.map(() => []));
  expect(await marked(schema, '{"count": 1.5}')).toEqual(["warning 1.5"]);
});

test("a schema that names no dialect is read as draft-07, where a list of schemas is of items by their place", async () => {
  const pair = object({ pair: { type: "array", items: [{ type: "string" }, { type: "number" }] } });
  expect(await marked(pair, '{"pair": ["a", "b"]}')).toEqual(['warning "b"']);
});

test("no address in a schema is asked for, and the rest of it holds", async () => {
  const asked = vi.fn(() => Promise.reject(new Error("offline")));
  vi.stubGlobal("fetch", asked);
  const part = { $ref: "https://foreign.example/part.json#/definitions/part" };
  const schema = object({ part, count: { type: "integer" } }, { $schema: "https://foreign.example/dialect.json" });
  const text = '{"$schema": "https://foreign.example/value.json", "part": {"any": 1}, "count": "one"}';
  expect(await marked(schema, text)).toEqual(['warning "one"']);
  const service = jsonService(servedSchema(schema));
  expect((await service.proposals("{}", 1)).map(({ label }) => label)).toEqual(["part", "count"]);
  await service.proposals(text, 1);
  await service.description(text, 3);
  expect(asked).not.toHaveBeenCalled();
});

test("a pattern is not checked, so that a slow one holds nothing up", async () => {
  const slow = "^(a+)+$";
  const text = JSON.stringify({ name: "a".repeat(26) + "b", ["a".repeat(26) + "b"]: 1 });
  const schema = object(
    { name: { type: "string", pattern: slow } },
    { patternProperties: { [slow]: { type: "string" } }, additionalProperties: false },
  );
  const start = performance.now();
  expect(await marked(schema, text)).toEqual([]);
  expect(performance.now() - start).toBeLessThan(1_000);
});

test("nothing is marked by a rule that only what was dropped made true", async () => {
  const code = { type: "string", pattern: "^[0-9]+$" };
  const word = { type: "string", pattern: "^[a-z]+$" };
  const schema = object({ one: { oneOf: [code, word] }, none: { not: code }, if: { if: code, then: false } });
  expect(await marked(schema, '{"one": "a", "none": "a", "if": "a"}')).toEqual([]);
});

test("a name or a value that reads like a keyword stays in a schema", async () => {
  const schema = object({ pattern: { enum: [{ format: "a" }] } }, { required: ["pattern"] });
  expect(await marked(schema, "{}")).toEqual(["warning {"]);
  expect(await marked(schema, '{"pattern": {"format": "a"}}')).toEqual([]);
  expect(await marked(schema, '{"pattern": {}}')).toEqual(["warning {}"]);
});

test("pinned values can lack what the schema requires, at every level", async () => {
  const inner = object({ id: { type: "string" }, size: { type: "integer" } }, { required: ["id"] });
  const schema = object({ place: inner, list: { type: "array", items: inner } }, { required: ["place", "list"] });
  const text = '{"place": {}, "list": [{"size": "big"}]}';
  expect(await marked(schema, text, true)).toEqual(['warning "big"']);
  expect(await marked(schema, text)).toHaveLength(3);
});

/** The text once the proposal with a label is taken at the end of `text`, with the selection between brackets. */
async function taken(schema: Schema, before: string, label: string, after = "") {
  const proposals = await jsonService(servedSchema(schema)).proposals(before + after, before.length);
  const { from, to, insert, selected } = proposals.find(each => each.label === label) ?? expect.fail("not proposed");
  const { anchor, head } = selected;
  const chosen = insert.slice(0, anchor) + "[" + insert.slice(anchor, head) + "]" + insert.slice(head);
  return (before + after).slice(0, from) + chosen + (before + after).slice(to);
}

test("a name and a value are inserted as the JSON that they are", async () => {
  const path = "C:\\{dir}\\$1";
  const schema = object({ path: { enum: [path, "b"] }, count: { type: "integer" }, box: { default: { deep: [1] } } });
  expect(await taken(schema, '{"pa', "path", '"}')).toBe('{"path": []}');
  expect(await taken(schema, '{"', "count", '"}')).toBe('{"count": [0]}');
  expect(await taken(schema, '{"path": ', JSON.stringify(path), "}")).toBe(`{"path": ${JSON.stringify(path)}[]}`);
  expect(await taken(schema, '{\n  "box": ', '{"deep":[1]}', "\n}")).toBe(
    '{\n  "box": {\n    "deep": [\n      1\n    ]\n  }[]\n}',
  );
});

test("a description is the plain words of the schema", async () => {
  const schema = object({ id: { description: "The *key* of <b>one</b>\n  C:\\x" } });
  expect(await jsonService(servedSchema(schema)).description('{"id": 1}', 2)).toBe("The *key* of <b>one</b>\n  C:\\x");
});

test("a schema that is nested too deep to be copied marks nothing", async () => {
  const levels = 4_000;
  const schema = JSON.parse('{"not":'.repeat(levels) + "{}" + "}".repeat(levels)) as Schema;
  expect(await marked(schema, '{"count": 1}')).toEqual([]);
});
