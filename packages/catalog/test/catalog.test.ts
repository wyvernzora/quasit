import { execFileSync } from "node:child_process";
import { unlink } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { filesystemCatalog } from "@quasit/catalog";

import { taskCatalogContract } from "../../../test/contracts/task-catalog.js";

import { code, formats, inference, metadata, workspace } from "./workspace.js";

describe("filesystemCatalog", () => {
  taskCatalogContract(async () => {
    const { catalog, put } = await workspace();
    const name = "support/route-ticket";
    await put(name + "/task.yaml", metadata);
    await put(name + "/task.ts", code);
    return {
      catalog,
      name,
      async edit() {
        await put(name + "/task.yaml", metadata.replace("Route", "Close"));
        await put(name + "/task.ts", "export default () => ({ closed: true })");
      },
    };
  });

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
    const record = (await catalog.snapshot()).get("support/route-ticket");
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
    expect((await catalog.snapshot()).get("a")?.artifact.payload.source).toContain("run");
  });

  it("keeps reviewed Markdown intact and model settings in the inference payload", async () => {
    const { root, catalog, put } = await workspace();
    const instructions = "# Review\r\n\r\nRead {{input}} as data.\n";
    await put("a/task.yaml", inference + "reasoningEffort: off\n");
    await put("a/task.md", instructions);
    await put("a/b/task.yaml", inference);
    await put("a/b/task.md", "Second");
    const first = await catalog.snapshot();
    expect(first).toEqual(await filesystemCatalog(formats, root).snapshot());
    expect(first.get("a")?.artifact).toEqual({
      version: 1,
      payload: { instructions, model: "test/classifier", reasoningEffort: "off" },
    });
    expect(first.get("a")?.manifest).not.toHaveProperty("model");
    expect(first.get("a/b")?.artifact.payload).toEqual({ instructions: "Second", model: "test/classifier" });
    await put("a/task.md", "Changed");
    expect((await catalog.snapshot()).get("a")?.revision).not.toBe(first.get("a")?.revision);
    expect(first.get("a")?.artifact.payload.instructions).toBe(instructions);
  });

  it("pins edits to either source, even when the compiler erases a type-only change", async () => {
    const { catalog, put, tasks } = await workspace();
    await put("x/task.yaml", metadata);
    await put("x/task.ts", code);
    const original = await catalog.snapshot();
    await put("x/task.ts", code.replace("object", "unknown"));
    const second = await catalog.snapshot();
    expect(second.get("x")?.revision).not.toBe(original.get("x")?.revision);
    expect(second.get("x")?.artifact).toEqual(original.get("x")?.artifact);
    await put("x/task.yaml", metadata + "limits: { maxDepth: 2 }");
    const third = await catalog.snapshot();
    expect(third.get("x")?.revision).not.toBe(second.get("x")?.revision);
    await unlink(join(tasks, "x/task.ts"));
    await expect(catalog.snapshot()).rejects.toThrow("task.ts");
    expect(original.get("x")?.artifact.payload.source).toContain("export default");
  });

  it("defaults to tasks under the working directory in a fresh host", async () => {
    const { root, put } = await workspace();
    await put("one/task.yaml", metadata);
    await put("one/task.ts", code);
    const program = `import { filesystemCatalog } from ${JSON.stringify(import.meta.resolve("@quasit/catalog"))};
      import { typescriptTask } from ${JSON.stringify(import.meta.resolve("@quasit/driver-typescript"))};
      console.log([...(await filesystemCatalog({ typescript: typescriptTask }).snapshot()).keys()].join(","));`;
    expect(
      execFileSync(process.execPath, ["--input-type=module", "-e", program], { cwd: root, encoding: "utf8" }).trim(),
    ).toBe("one");
  });
});
