import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, onTestFinished, test, vi } from "vitest";

import { compileForeignSchema, type Json, type JsonObject } from "@quasit/core";
import { checkTasks, type ToolTypes } from "@quasit/driver-typescript";

import { declarationsBudget } from "../../src/check/declarations/generate.js";

vi.setConfig({ testTimeout: 60_000 });

const empty = { type: "object", properties: {}, additionalProperties: false };
const open = { type: "object" };
const closed = (properties: JsonObject) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const tool = (alias: string, input: JsonObject, output: JsonObject = empty): ToolTypes => ({
  alias,
  description: "",
  input,
  output,
});

/** Check one task whose default export is `body`, given `{ tools }`, against `tools` and its own schemas. */
async function check(tools: ToolTypes[], body: string, own: { input?: JsonObject; output?: JsonObject } = {}) {
  const source = `import type { Input, Output, Context } from "./types.js";\nexport default ${body};\n`;
  const task = { source, input: own.input ?? empty, output: own.output ?? empty, tools };
  const [checked] = await checkTasks([task], new AbortController().signal);
  if (!checked) {
    throw new Error("No answer");
  }
  return checked;
}

const codes = (checked: Awaited<ReturnType<typeof check>>) => checked.problems.map(problem => problem.code);

test("a tool aliased as a keyword such as new is a callable member", async () => {
  const body = "async (_: Input, { tools }: Context): Promise<Output> => tools.new({})";
  expect((await check([tool("new", empty)], body)).problems).toEqual([]);
});

test("a closed object with no properties admits only an empty object", async () => {
  const call = (args: string) => `async (_: Input, { tools }: Context): Promise<Output> => tools.read(${args})`;
  expect((await check([tool("read", empty)], call("{}"))).problems).toEqual([]);
  expect(codes(await check([tool("read", empty)], call("{ extra: true }")))).toEqual(["TS2322"]);
  expect(codes(await check([], "(): Output => 42"))).toEqual(["TS2322"]);
});

test("a closed value forwards where an open object is expected, nested objects included", async () => {
  const id = { id: { type: "string" } };
  const nested = closed({ n: closed({ x: { type: "integer" } }) });
  const tools = [
    tool("read", open),
    tool("a", empty, nested),
    tool("b", { type: "object", properties: { n: open } }),
    tool("get", empty, closed(id)),
  ];
  const own = { input: closed(id), output: { type: "object", properties: id, required: ["id"] } };
  const bodies = [
    "async (input: Input, { tools }: Context): Promise<Output> => (await tools.read(input), { id: input.id })",
    "async (_: Input, { tools }: Context): Promise<Output> => (await tools.b(await tools.a({})), { id: '' })",
    "async (_: Input, { tools }: Context): Promise<Output> => tools.get({})",
  ];
  const checked = await Promise.all(bodies.map(async body => codes(await check(tools, body, own))));
  expect(checked).toEqual([[], [], []]);
});

test("the tools cannot be replaced, as the sandbox freezes them", async () => {
  const body = "(_: Input, { tools }: Context): Output => { tools.read = async () => ({}); return {}; }";
  expect(codes(await check([tool("read", empty)], body))).toEqual(["TS2540"]);
});

test("array length bounds type a plain array, however large", async () => {
  const bounded = { type: "array", items: { type: "string" }, minItems: 5_000_000, maxItems: 6_000_000 };
  const t = tool("t", { type: "object", properties: { a: bounded } });
  const checked = await check([t], "async (_: Input, { tools }: Context): Promise<Output> => tools.t({ a: ['x'] })");
  expect(checked.problems).toEqual([]);
  expect(checked.declarations).toMatch(/a\?: string\[\];/);
});

test("a tool whose types are over the budget is typed as unknown and named, and the others stay typed", async () => {
  const values = Array.from({ length: declarationsBudget / 8 }, (_, i) => "value" + String(i));
  const big = tool("big", { type: "object", properties: { v: { enum: values } } });
  const body = "async (_: Input, { tools }: Context): Promise<Output> => (await tools.big(1), tools.small({}))";
  const checked = await check([big, tool("small", empty)], body);
  expect(checked.untyped).toEqual(["big"]);
  expect(checked.problems).toEqual([]);
  expect(checked.declarations?.length).toBeLessThan(declarationsBudget);
  expect(codes(await check([big, tool("small", empty)], body.replace("small({})", "small(1)")))).toEqual(["TS2345"]);
});

test("a 2020-12 tuple types its elements in order", async () => {
  const pair = { type: "array", prefixItems: [{ type: "string" }, { type: "integer" }], items: false };
  const t = tool("t", closed({ pair }));
  const call = (value: string) =>
    `async (_: Input, { tools }: Context): Promise<Output> => tools.t({ pair: ${value} })`;
  expect((await check([t], call('["a", 1]'))).problems).toEqual([]);
  expect(codes(await check([t], call('["a", "b"]')))).toEqual(["TS2322"]);
});

test.each([
  ["a 2020-12 tuple", { prefixItems: [{ type: "string" }, { type: "integer" }], items: false }],
  ["a draft-07 tuple", { items: [{ type: "string" }, { type: "integer" }], additionalItems: false }],
])("%s types the elements at or past minItems as optional", async (_, elements) => {
  const call = (value: string) =>
    `async (_: Input, { tools }: Context): Promise<Output> => tools.t({ pair: ${value} })`;
  const typed = (minItems?: number) =>
    tool("t", closed({ pair: { type: "array", ...elements, ...(minItems !== undefined && { minItems }) } }));
  for (const value of ["[]", '["x"]', '["x", 1]']) {
    expect((await check([typed()], call(value))).problems).toEqual([]);
  }
  expect(codes(await check([typed()], call('["x", 1, 2]')))).toEqual(["TS2322"]);
  expect(codes(await check([typed(1)], call("[]")))).toEqual(["TS2322"]);
  expect((await check([typed(1)], call('["x"]'))).problems).toEqual([]);
});

test.each([
  ["a 2020-12 tuple", { prefixItems: [{ type: "string" }], items: false }],
  ["a draft-07 tuple", { items: [{ type: "string" }], additionalItems: false }],
])("%s closed to more elements stays closed when its minItems is past its length", async (_, elements) => {
  const t = tool("t", closed({ pair: { type: "array", ...elements, minItems: 3 } }));
  const call = (value: string) =>
    `async (_: Input, { tools }: Context): Promise<Output> => tools.t({ pair: ${value} })`;
  expect((await check([t], call('["x"]'))).problems).toEqual([]);
  expect(codes(await check([t], call('["x", 1]')))).toEqual(["TS2322"]);
});

test.each([
  ["a 2020-12 tuple", { $schema: "https://json-schema.org/draft/2020-12/schema" }, "prefixItems"],
  ["a draft-07 tuple", {}, "items"],
])("%s that says nothing of further elements types them as unknown", async (_, dialect, keyword) => {
  const input = {
    ...dialect,
    ...closed({ pair: { type: "array", [keyword]: [{ type: "string" }, { type: "integer" }] } }),
  };
  const call = (value: string) =>
    `async (_: Input, { tools }: Context): Promise<Output> => tools.t({ pair: ${value} })`;
  const validate = compileForeignSchema(input);
  const values = ["[]", '["s"]', '["s", 1]', '["s", 1, true]', '["s", "t"]'];
  const typed = await Promise.all(
    values.map(async value => !(await check([tool("t", input)], call(value))).problems.length),
  );
  // Wherever the type and the schema disagree, the type is the looser one.
  expect(values.filter((value, i) => validate({ pair: JSON.parse(value) as Json }) && !typed[i])).toEqual([]);
  expect(typed).toEqual([true, true, true, true, false]);
});

test("a file named like one of TypeScript's libraries is read only from TypeScript's own directory", async () => {
  const directory = await mkdtemp(join(tmpdir(), "quasit-lib-"));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const canary = "canary-" + randomUUID();
  // A script, so that once read, its type is global and its text would appear in the task's problem.
  const path = join(directory, "lib.es2099.d.ts");
  await writeFile(path, `type Canary = "${canary}";\n`);
  const source =
    `/// <reference path=${JSON.stringify(path)} />\n` +
    `import type * as planted from ${JSON.stringify(join(directory, "lib.es2099.js"))};\n` +
    `import type { Output } from "./types.js";\n` +
    `const leaked: 0 = "" as Canary;\n` +
    `export default (): Output => ({ ...{ leaked } }) as planted.None;\n`;
  const [checked] = await checkTasks(
    [{ source, input: empty, output: empty, tools: [] }],
    new AbortController().signal,
  );
  expect(JSON.stringify(checked)).not.toContain(canary);
  // The reference and the import find no file, so `Canary` is not declared.
  expect(new Set(checked?.problems.map(problem => problem.code))).toEqual(new Set(["TS6053", "TS2307", "TS2304"]));
});

test("a byte order mark takes no column, as an editor shows the file", async () => {
  const source = String.fromCharCode(0xfeff) + "const wrong: string = 1;\nexport default (): Output => ({});\n";
  const header = 'import type { Output } from "./types.js";';
  const [checked] = await checkTasks(
    [{ source: source.replace("\n", " " + header + "\n"), input: empty, output: empty, tools: [] }],
    new AbortController().signal,
  );
  expect(checked?.problems).toMatchObject([{ file: "task.ts", line: 1, column: 7, code: "TS2322" }]);
});
