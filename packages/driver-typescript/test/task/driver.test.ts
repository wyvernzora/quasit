import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, onTestFinished, test, vi } from "vitest";

import { filesystemCatalog } from "@quasit/catalog";
import { codes, type HostTool } from "@quasit/core";
import { createTypeScriptDriver, typescriptTask } from "@quasit/driver-typescript";

import { callsOf } from "../../../core/test/support/recording/observations.js";
import { evaluatorFor } from "../support/evaluation.js";
import { contract, lookup, schema, task } from "../support/tasks.js";

test("filesystem tasks receive only bound aliases and explicit schemas override TypeScript annotations", async () => {
  const root = await mkdtemp(join(tmpdir(), "quasit-tasks-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const path = join(root, "tasks", "load");
  await mkdir(path, { recursive: true });
  await writeFile(
    join(path, "task.yaml"),
    `
driver: typescript
description: Private metadata
input: ${JSON.stringify(schema)}
output: ${JSON.stringify(schema)}
tools: [{ alias: read, target: store/get }]
`,
  );
  await writeFile(
    join(path, "task.ts"),
    `
    interface Item { id: number | string }
    interface Context { tools: { read(item: Item): Promise<Item> } }
    export default async function load(input: Item, context: Context): Promise<Item> {
      if (Object.keys(context).join() !== "tools" || Object.keys(context.tools).join() !== "read")
        throw Error("Unexpected context");
      if (input.id === 1) return context.tools.read({ id: "wrong" });
      if (input.id === 2) return { id: "wrong" };
      return context.tools.read(input);
    }
  `,
  );
  const execute = vi.fn<HostTool["execute"]>().mockResolvedValueOnce({ id: "wrong" }).mockResolvedValue({ id: 4 });
  const { evaluate } = evaluatorFor(filesystemCatalog({ typescript: typescriptTask }, root), [{ contract, execute }]);
  for (const id of ["wrong", 1, 2, 3]) {
    await expect(evaluate("load", { id })).rejects.toMatchObject({ code: codes.invalid });
  }
  await expect(evaluate("load", { id: 4 })).resolves.toEqual({ id: 4 });
  expect(execute.mock.calls.map(([args]) => args)).toEqual([{ id: 3 }, { id: 4 }]);
});

test("identical child calls made together have independent guests and each gets its own reply", async () => {
  const parent = task(
    "root",
    "export default async (input, { tools }) => ({ replies: await Promise.all([tools.child(input), tools.child(input)]) })",
    { tools: [{ alias: "child", target: "nested" }] },
  );
  const nested = task(
    "nested",
    `let used = false;
    export default (input, { tools }) => {
      if (used || tools.child) throw Error("shared scope");
      used = true;
      return tools.read(input);
    }`,
    { tools: [lookup], input: schema, output: schema },
  );
  const driver = createTypeScriptDriver();
  const open = vi.spyOn(driver, "open");
  const execute = vi.fn<HostTool["execute"]>().mockResolvedValueOnce({ id: 1 }).mockResolvedValueOnce({ id: 2 });
  const { start } = evaluatorFor([parent, nested], [{ contract, execute }], driver);
  const { result, records } = start("root", { id: 7 });
  await expect(result).resolves.toEqual({ replies: [{ id: 1 }, { id: 2 }] });
  expect(execute.mock.calls.map(([args]) => args)).toEqual([{ id: 7 }, { id: 7 }]);
  expect(new Set(open.mock.calls.map(([, , invocation]) => invocation)).size).toBe(3);
  expect(callsOf(records, "nested")).toMatchObject([
    { issue: { step: { path: "0/0" } }, answer: { body: { output: { id: 1 } } } },
    { issue: { step: { path: "0/1" } }, answer: { body: { output: { id: 2 } } } },
  ]);
});

test("unbound names cannot dispatch, and a granted prototype-shaped alias works", async () => {
  const execute = vi.fn<HostTool["execute"]>().mockResolvedValue({ id: 5 });
  const root = task("root", "export default (input, {tools}) => tools[input.name]({id: 1})", {
    tools: [{ ...lookup, alias: "__proto__" }],
  });
  const { evaluate } = evaluatorFor([root], [{ contract, execute }]);
  for (const name of [lookup.target, "read", "constructor"]) {
    await expect(evaluate("root", { name })).rejects.toMatchObject({ code: codes.internal });
  }
  expect(execute).not.toHaveBeenCalled();
  await expect(evaluate("root", { name: "__proto__" })).resolves.toEqual({ id: 5 });
});

test("an invalid nested output and a host failure remain typed without disclosing diagnostics", async () => {
  const root = task("root", "export default (input, {tools}) => tools.child(input)", {
    tools: [{ alias: "child", target: "nested" }],
  });
  const nested = task("nested", "export default (input, {tools}) => input.id ? tools.read(input) : {}", {
    tools: [lookup],
    output: schema,
  });
  const execute = vi.fn<HostTool["execute"]>().mockRejectedValue(new Error("private detail"));
  const { evaluate } = evaluatorFor([root, nested], [{ contract, execute }]);
  await expect(evaluate("root", {})).rejects.toMatchObject({ code: codes.invalid });
  await expect(evaluate("root", { id: 1 })).rejects.toMatchObject({
    code: codes.tool,
    message: "Task failed: root",
  });
});

test("rejects unsupported or malformed artifacts and non-object output", async () => {
  const root = task("root", "export default () => []");
  const invalid = {
    ...root,
    manifest: { ...root.manifest, name: "invalid" },
    artifact: { version: 1, payload: { source: 1 } },
  };
  const old = { ...root, manifest: { ...root.manifest, name: "old" }, artifact: { ...root.artifact, version: 2 } };
  const { evaluate } = evaluatorFor([root, invalid, old]);
  await expect(evaluate("old", {})).rejects.toMatchObject({ code: codes.unavailable });
  for (const name of ["invalid", "root"]) {
    await expect(evaluate(name, {})).rejects.toMatchObject({ code: codes.invalid });
  }
});
