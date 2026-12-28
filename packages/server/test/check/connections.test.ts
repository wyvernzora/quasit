import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import ts from "typescript";
import { expect, onTestFinished, test, vi } from "vitest";

import { RunError } from "@quasit/core";

import { serveMcp, text, type McpTool } from "../../../driver-mcp/test/mcp-server.js";
import { secret } from "../../../driver-mcp/test/server.js";
import { apiServer, call } from "../support/api-workspace.js";
import { at, binding, checked, imports, manifest } from "../support/check-workspace.js";
import { connectionSettings, settingsFile } from "../support/server-workspace.js";

vi.setConfig({ testTimeout: 60_000 });

const mcp = (name: string, url: string) =>
  `${name}:\n  driver: mcp\n  url: ${url}\n  auth: { header: Authorization, secret: token }\n`;
const env = { token: secret };
const tool = (name: string, inputSchema: object, outputSchema?: object): McpTool => ({
  definition: { name, inputSchema, ...(outputSchema && { outputSchema }) } as McpTool["definition"],
  call: () => text(name),
});
const loose = "{ type: object }";
const caller = (name: string, tools: string, body = "export default (): Output => ({});\n") => ({
  [`tasks/${name}/task.yaml`]: manifest(loose, loose, tools),
  [`tasks/${name}/task.ts`]: imports + body,
});

test("a binding into an unreachable connection is unverified and typed unknown, an unusable tool is a diagnostic", async () => {
  const down = await serveMcp([]);
  await down.stop();
  const wiki = await serveMcp([
    tool(
      "search",
      { type: "object", properties: { q: { type: "string" } }, required: ["q"] },
      { type: "object", properties: { hits: { type: "integer" } }, required: ["hits"] },
    ),
    tool("nope", { type: "object", properties: { x: { type: "nope" } } }),
  ]);
  const search =
    'export default async (_: Input, { tools }: Context): Promise<Output> => {\n  const { hits }: { hits: number } = await tools.search({ q: "a" });\n  await tools.thing({ any: hits });\n  return {};\n};\n';
  const files: Record<string, string> = {
    [settingsFile]: connectionSettings(mcp("down", down.url) + mcp("wiki", wiki.url)),
    ...caller(
      "search",
      binding("search", "wiki/search") + binding("thing", "down/thing") + binding("gone", "nowhere"),
      search,
    ),
    ...caller("nope", binding("nope", "wiki/nope")),
  };
  const { port, server, entries } = await apiServer(files, undefined, env);
  const answer = await checked(port);
  const yaml = (name: string) => files[`tasks/${name}/task.yaml`] ?? "";
  expect(answer).toMatchObject({ ok: false, unreachable: ["down"], unusable: ["wiki/nope"] });
  expect(answer.unverified).toEqual([{ file: "tasks/search/task.yaml", alias: "thing", target: "down/thing" }]);
  const code = await server.engine
    .invoke("nope", {})
    .catch((error: unknown) => (error instanceof RunError ? error.code : "thrown"));
  expect(answer.diagnostics).toEqual([
    {
      file: "tasks/nope/task.yaml",
      ...at(yaml("nope"), "alias: nope"),
      code,
      message: "Tool source unavailable: wiki",
    },
    {
      file: "tasks/search/task.yaml",
      ...at(yaml("search"), "alias: gone"),
      code: "unavailable",
      message: "Missing or ambiguous tool: nowhere",
    },
  ]);
  expect(answer.types["tasks/search/types.d.ts"]).toContain('readonly "thing": (input: unknown) => Promise<unknown>;');
  for (const leak of [secret, down.url, wiki.url]) {
    expect(JSON.stringify([answer, entries])).not.toContain(leak);
  }
});

/** Every top-level statement of a declarations file, by kind. */
const statements = (declarations: string) =>
  ts.createSourceFile("types.d.ts", declarations, ts.ScriptTarget.ES2022).statements.map(s => ts.SyntaxKind[s.kind]);

test("hostile schemas read no file, ask no server, execute nothing, and each is typed or reported", async () => {
  const directory = await mkdtemp(join(tmpdir(), "quasit-schemas-"));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const planted = "read-from-the-file-7a1c";
  await writeFile(join(directory, "schema.json"), JSON.stringify({ type: "string", description: planted }));
  // Opening a FIFO for reading blocks until a writer comes, so a converter that read it would never finish.
  execFileSync("mkfifo", [join(directory, "pipe.json")]);
  const requests: string[] = [];
  const recorder = createServer((request, response) => {
    requests.push(request.url ?? "");
    response.end(JSON.stringify({ type: "string", description: planted }));
  });
  recorder.listen(0, "127.0.0.1");
  await once(recorder, "listening");
  onTestFinished(
    () =>
      new Promise<void>(resolve => {
        recorder.close(() => {
          resolve();
        });
      }),
  );
  const url = `http://127.0.0.1:${String((recorder.address() as AddressInfo).port)}/schema.json`;
  const hostile = "a */ export const leaked = 1; /* `b` \"c\" 'd'\nnext\u2028line";
  const object = (properties: object) => ({ type: "object", properties });
  const deep = (depth: number): object => (depth ? object({ next: deep(depth - 1) }) : { type: "string" });
  const tools: Record<string, object> = {
    file: object({ a: { $ref: "file://" + join(directory, "schema.json") } }),
    relative: object({ a: { $ref: "schema.json" } }),
    pipe: object({ a: { $ref: "file://" + join(directory, "pipe.json") } }),
    remote: object({ a: { $ref: url } }),
    recursive: object({ next: { $ref: "#" } }),
    text: JSON.parse(
      `{"type":"object","description":${JSON.stringify(hostile)},"patternProperties":{"^x */ export const pattern = 1; /* */ y$":{"type":"string"}},"properties":{"__proto__":{"type":"string","description":${JSON.stringify(hostile)}},"constructor":{"type":"string"},${JSON.stringify(hostile)}:{"enum":[${JSON.stringify(hostile)},"*/"]}}}`,
    ) as object,
    enum: object({ a: { enum: Array.from({ length: 3000 }, (_, i) => "v" + String(i)) } }),
    deep: deep(200),
  };
  const calls: string[] = [];
  const served = await serveMcp(
    Object.entries(tools).map(([name, schema]) => ({
      ...tool(name, schema),
      call: () => (calls.push(name), text("")),
    })),
  );
  const names = Object.keys(tools);
  const files: Record<string, string> = {
    [settingsFile]: connectionSettings(mcp("evil", served.url)),
    ...caller("evil", names.map(name => binding(name, "evil/" + name)).join("")),
  };
  const { port, entries } = await apiServer(files, undefined, env);
  const answer = await checked(port);
  const declarations = answer.types["tasks/evil/types.d.ts"] ?? "";
  expect(new Set(statements(declarations))).toEqual(new Set(["TypeAliasDeclaration"]));
  expect(JSON.stringify([answer, entries])).not.toContain(planted);
  expect(requests).toEqual([]);
  expect(calls).toEqual([]);
  // A tool is either typed, with a function in Context, or reported at its binding and typed as unknown.
  const reported = new Set(answer.diagnostics.map(({ line }) => line));
  for (const name of names) {
    const typed = !new RegExp(`"${name}": \\(input: unknown\\)`).test(declarations);
    expect([name, typed || reported.has(at(files["tasks/evil/task.yaml"] ?? "", "alias: " + name).line)]).toEqual([
      name,
      true,
    ]);
  }
  expect(answer.unusable).toEqual(
    expect.arrayContaining(["evil/file", "evil/remote", "evil/pipe", "evil/relative", "evil/recursive", "evil/deep"]),
  );
  // Text of every kind comes out inert, so these convert and are typed.
  expect(declarations).toContain('readonly "text": (input: TextInput) => Promise<TextOutput>;');
  expect(declarations).toContain('readonly "enum": (input: EnumInput) => Promise<EnumOutput>;');
  expect(answer.diagnostics.filter(({ file }) => file.endsWith("task.ts") || file.endsWith("types.d.ts"))).toEqual([]);
  expect((await call(port, "GET", "/contracts")).status).toBe(200);
});
