import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import ts from "typescript";
import { expect, onTestFinished, test, vi } from "vitest";

import type { JsonObject } from "@quasit/core";
import { type CheckTask, checkTasks, declarationsMarker, type ToolTypes } from "@quasit/driver-typescript";

import { declarationParts } from "../../src/check/declarations/parts.js";

vi.setConfig({ testTimeout: 60_000 });

const empty = { type: "object", properties: {}, additionalProperties: false };
const imports = 'import type { Input, Output, Context } from "./types.js";\n';

async function check(
  tools: ToolTypes[],
  body = "export default (): Output => ({});\n",
  input: JsonObject = empty,
  header = imports,
) {
  const task: CheckTask = { source: header + body, input, output: empty, tools };
  const [checked] = await checkTasks([task], new AbortController().signal);
  if (!checked) {
    throw new Error("No answer");
  }
  return checked;
}

/** Every top-level statement of the declarations, by kind, and every property name in them. */
function shape(text: string) {
  const file = ts.createSourceFile("types.d.ts", text, ts.ScriptTarget.ES2022, true);
  const names: string[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isPropertySignature(node) || ts.isMethodSignature(node)) && !ts.isComputedPropertyName(node.name)) {
      names.push(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return { statements: file.statements.map(statement => ts.SyntaxKind[statement.kind]), names };
}

const tool = (alias: string, input: JsonObject, description = ""): ToolTypes => ({
  alias,
  description,
  input,
  output: empty,
});

test("a task gets Input, Output and a Context whose tools take their inputs, and the file starts with the marker", async () => {
  const input = {
    type: "object",
    properties: { id: { type: "string" } },
    required: ["id"],
    additionalProperties: false,
  };
  const body =
    "export default async (input: Input, { tools }: Context): Promise<Output> => tools.read({ id: input.id });\n";
  const checked = await check([tool("read", input, "Read one")], body, input);
  expect(checked.problems).toEqual([]);
  expect(checked.declarations?.split("\n")[0]).toBe(declarationsMarker);
  expect(shape(checked.declarations ?? "").statements).toEqual(Array(5).fill("TypeAliasDeclaration"));
  const wrong = await check([tool("read", input)], body.replace("{ id: input.id }", "{ id: 1 }"), input);
  expect(wrong.problems).toMatchObject([{ file: "task.ts", code: "TS2322" }]);
});

test("a call may not send a pinned property again, even to a target whose input is open", async () => {
  const open = { type: "object", properties: { key: { type: "string" } } };
  const pinned: ToolTypes = { ...tool("get", open), pinned: ["namespace", "it's"] };
  const call = (args: string) =>
    `export default async ({}, { tools }: Context): Promise<Output> => tools.get(${args});\n`;
  expect((await check([pinned], call('{ key: "k", other: 1 }'))).problems).toEqual([]);
  for (const args of ['{ key: "k", namespace: "x" }', '{ "it\'s": 1 }']) {
    expect((await check([pinned], call(args))).problems).toMatchObject([{ file: "task.ts", code: "TS2322" }]);
  }
  expect((await check([tool("get", open)], call('{ namespace: "x" }'))).problems).toEqual([]);
});

test("text of a schema stays inert in the declarations and names exactly what it named", async () => {
  const hostile = "a */ export const leaked = 1; /* `b` \"c\" 'd'\nnext\r\nline end";
  const j = JSON.stringify;
  // Parsed, so that `__proto__` is an own key, as a schema read from JSON has it.
  const schema = JSON.parse(`{
    "type": "object",
    "description": ${j(hostile)},
    "properties": {
      ${j(hostile)}: { "type": "string", "enum": [${j(hostile)}, "*/", "\`"], "description": ${j(hostile)} },
      "constructor": { "type": "string" },
      "__proto__": { "type": "string" }
    },
    "patternProperties": { ${j("^x*/y*/ export const p = 2; /*")}: { "type": "string" } },
    "required": [${j(hostile)}, "constructor", "__proto__"],
    "additionalProperties": false
  }`) as JsonObject;
  const value = `{ ${JSON.stringify(hostile)}: "*/", constructor: "x", ["__proto__"]: "y" }`;
  const body = `export default async ({}: Input, { tools }: Context): Promise<Output> => tools.odd(${value});\n`;
  const checked = await check([tool("odd", schema, hostile)], body);
  expect(checked.problems).toEqual([]);
  const { statements, names } = shape(checked.declarations ?? "");
  expect(statements.every(kind => kind === "InterfaceDeclaration" || kind === "TypeAliasDeclaration")).toBe(true);
  expect(names).toEqual(expect.arrayContaining([hostile, "constructor", "__proto__", "odd"]));
  expect(checked.declarations).not.toMatch(/^export const/m);
  const refused = await check([tool("odd", schema)], body.replace('"*/"', '"other"'));
  expect(refused.problems).toMatchObject([{ code: "TS2322" }]);
});

test("a reference to a file or a URL resolves nothing and types that tool as unknown", async () => {
  const directory = await mkdtemp(join(tmpdir(), "quasit-refs-"));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "schema.json");
  await writeFile(file, JSON.stringify({ type: "string", description: "read-from-the-file" }));
  const received: string[] = [];
  const server = createServer((request, response) => {
    received.push(request.url ?? "");
    response.end(JSON.stringify({ type: "string", description: "read-from-the-server" }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(
    () =>
      new Promise<void>(resolve => {
        server.close(() => {
          resolve();
        });
      }),
  );
  const url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/schema.json`;
  const at = (ref: string) => ({ type: "object", properties: { a: { $ref: ref } }, required: ["a"] });
  const checked = await check([tool("local", at(file)), tool("relative", at("schema.json")), tool("remote", at(url))]);
  expect(checked.untyped).toEqual(["local", "relative", "remote"]);
  expect(checked.declarations).not.toMatch(/read-from/);
  expect(checked.declarations).toContain('readonly "local": (input: unknown) => Promise<unknown>;');
  expect(received).toEqual([]);
});

test("a recursive, huge or deeply nested schema types correctly or as unknown, and never takes the check down", async () => {
  const recursive = { type: "object", properties: { next: { $ref: "#" } } };
  const huge = { type: "object", properties: { v: { enum: Array.from({ length: 3000 }, (_, i) => "v" + String(i)) } } };
  let deep: JsonObject = { type: "string" };
  for (let i = 0; i < 200; i++) {
    deep = { type: "object", properties: { d: deep }, required: ["d"] };
  }
  const body = 'export default async ({}: Input, { tools }: Context): Promise<Output> => tools.huge({ v: "v2999" });\n';
  const checked = await check([tool("recursive", recursive), tool("huge", huge), tool("deep", deep)], body);
  expect(checked.problems).toEqual([]);
  expect(checked.declarations).toContain('"v2999"');
});

test("anything but exported types of data in the converter's text is refused", () => {
  const root = "export interface R {\n  a: A;\n}\n";
  expect(declarationParts(root + "export interface A {\n  b: string;\n}\n", "R").names).toEqual(new Map([["a", "A"]]));
  for (const text of [
    "export const leaked = 1;\n",
    "export interface A {\n  b: import('node:fs').Stats;\n}\n",
    "export type A = typeof globalThis;\n",
    "declare global {\n  var x: string;\n}\n",
    "export interface A {\n  [Symbol.iterator]: string;\n}\n",
    "export interface A {\n  b: string;\n",
  ]) {
    expect(() => declarationParts(root + text, "R")).toThrow("exported types");
  }
});

test("the library is the transpile target's: no DOM, no Node, even when a task asks for them", async () => {
  // Directives count only before the first statement.
  const header = '/// <reference lib="dom" />\n/// <reference types="node" />\n' + imports;
  const checked = await check([], "export default (): Output => ({ a: [document, process] });\n", empty, header);
  // Cannot find name 'document', and cannot find name 'process'.
  expect(checked.problems.map(problem => problem.code)).toEqual(expect.arrayContaining(["TS2584", "TS2591"]));
});

test("a default export of the wrong shape is reported at the default export, with TypeScript's message", async () => {
  const body = "const helper = 1;\nexport default (input: number): Output => ({});\n";
  const checked = await check([], body);
  expect(checked.problems).toEqual([
    { file: "task.ts", line: 3, column: 1, code: "TS2322", message: expect.stringMatching(/not assignable/) as string },
  ]);
});
