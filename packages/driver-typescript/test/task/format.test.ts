import { unlink } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { codes } from "@quasit/core";
import { typescriptTask } from "@quasit/driver-typescript";

import { code, metadata, workspace } from "../support/workspace.js";

describe("filesystemCatalog", () => {
  it("prepares one self-contained ESM module without evaluating it or deriving schemas from interfaces", async () => {
    const { catalog, put } = await workspace();
    const path = "support/route-ticket/";
    await put(
      path + "task.yaml",
      metadata +
        `
tools:
  - alias: getTicket
    target: support/get-ticket
    revision: abc
    expected:
      input: { type: object }
      output: { type: object }
limits:
  timeoutMs: 500
  maxDepth: 2
  maxConcurrency: 1
  maxToolCalls: 4
  maxModelRequests: 0
  maxBytes: 1024
  maxTokens: 0
`,
    );
    await put(
      path + "task.ts",
      `
      throw new Error("must never run during loading");
      interface Ticket { id: string }
      interface Context { tools: { getTicket(input: Ticket): Promise<Ticket> } }
      export default async function route(input: Ticket, { tools }: Context) {
        return tools.getTicket(input);
      }
    `,
    );
    const record = (await catalog.snapshot()).tasks.get("support/route-ticket");
    expect(record?.manifest).toEqual({
      name: "support/route-ticket",
      description: "Route a ticket",
      driver: "typescript",
      input: { type: "object" },
      output: { type: "object" },
      tools: [
        {
          alias: "getTicket",
          target: "support/get-ticket",
          revision: "abc",
          expected: { input: { type: "object" }, output: { type: "object" } },
        },
      ],
      limits: {
        timeoutMs: 500,
        maxDepth: 2,
        maxConcurrency: 1,
        maxToolCalls: 4,
        maxModelRequests: 0,
        maxTokens: 0,
        maxBytes: 1024,
      },
    });
    expect(Object.isFrozen(record?.manifest.tools?.[0]?.expected?.output)).toBe(true);
    expect(record?.artifact.version).toBe(1);
    const source = record?.artifact.payload.source;
    expect(source).toContain("throw new Error");
    expect(source).toContain("export default async function route(input, { tools })");
    expect(source).not.toContain("interface");
  });

  it.each([
    "const run = (input: object) => input; export { run as default }",
    "function run(input: object) { return input; } export default run;",
  ])("accepts a local function as the default export: %s", async source => {
    const { catalog, put } = await workspace();
    await put("a/task.yaml", metadata);
    await put("a/task.ts", source);
    expect((await catalog.snapshot()).tasks.get("a")?.artifact.payload.source).toContain("run");
  });

  it("pins edits to either source, even when the compiler erases a type-only change", async () => {
    const { catalog, put, tasks } = await workspace();
    await put("x/task.yaml", metadata);
    await put("x/task.ts", code);
    const { tasks: original } = await catalog.snapshot();
    await put("x/task.ts", code.replace("object", "unknown"));
    const { tasks: second } = await catalog.snapshot();
    expect(second.get("x")?.revision).not.toBe(original.get("x")?.revision);
    expect(second.get("x")?.artifact).toEqual(original.get("x")?.artifact);
    await put("x/task.yaml", metadata + "limits: { maxDepth: 2 }");
    const { tasks: third } = await catalog.snapshot();
    expect(third.get("x")?.revision).not.toBe(second.get("x")?.revision);
    await unlink(join(tasks, "x/task.ts"));
    await expect(catalog.snapshot()).rejects.toThrow("task.ts");
    expect(original.get("x")?.artifact.payload.source).toContain("export default");
  });
});

it.each([
  ["export default () => {", /task.ts:1:/],
  ["export const named = () => 1", /default-export/],
  ["export default 123", /default-export/],
  ["export default function* bad() {}", /default-export/],
  ["export default () => 1; export default () => 2;", /Duplicate export/],
  ["import 'node:fs'; export default () => 1", /self-contained/],
  ["export default () => import('node:fs')", /self-contained/],
  ["export * from '../outside'; export default () => 1", /self-contained/],
] as const)("rejects invalid modules before dispatch: %s", async (source, problem) => {
  const { catalog, put } = await workspace();
  await put("x/task.yaml", metadata);
  await put("x/task.ts", source);
  const result = catalog.snapshot();
  await expect(result).rejects.toThrow("x/task.ts");
  await expect(result).rejects.toThrow(problem);
});

it("rejects a TypeScript manifest that carries another driver's key", async () => {
  const { catalog, put } = await workspace();
  await put("support/x/task.yaml", metadata + "model: test/x\n");
  await put("support/x/task.ts", code);
  const result = catalog.snapshot();
  await expect(result).rejects.toMatchObject({ code: codes.invalid });
  await expect(result).rejects.toThrow("support/x/task.yaml");
  await expect(result).rejects.toThrow(/: Unknown field in manifest$/);
  expect(typescriptTask.keys ?? []).toEqual([]);
});
