import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, onTestFinished, test, vi } from "vitest";

import { filesystemCatalog } from "@quasit/catalog";
import { codes, createEngine, type HostTool, type JsonObject } from "@quasit/core";
import { createTypeScriptDriver, typescriptTask } from "@quasit/driver-typescript";

import { task, contract, engineFor, lookup, schema } from "../support/tasks.js";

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
  const engine = createEngine({
    tasks: filesystemCatalog({ typescript: typescriptTask }, root),
    drivers: { typescript: createTypeScriptDriver() },
    tools: [{ contract, execute }],
    policy: () => true,
  });
  onTestFinished(() => engine.close());
  for (const id of ["wrong", 1, 2, 3]) {
    await expect(engine.invoke("load", { id })).rejects.toMatchObject({ code: codes.invalid });
  }
  await expect(engine.invoke("load", { id: 4 })).resolves.toMatchObject({ output: { id: 4 } });
  expect(execute.mock.calls.map(([args]) => args)).toEqual([{ id: 3 }, { id: 4 }]);
});

test("identical parallel child calls have independent guests and match replies despite reverse completion", async () => {
  const parent = task(
    "root",
    `export default async (input, { tools }) => {
    const first = tools.child(input);
    const second = tools.child(input).then(async reply => { await tools.release(reply); return reply; });
    return { replies: await Promise.all([first, second]) };
  }`,
    {
      tools: [
        { alias: "child", target: "nested" },
        { alias: "release", target: "release-first" },
      ],
    },
  );
  const nested = task(
    "nested",
    `let used = false;
    export default (input, { tools }) => {
      if (used || tools.release) throw Error("shared scope");
      used = true;
      return tools.read(input);
    }`,
    { tools: [lookup], input: schema, output: schema },
  );
  const driver = createTypeScriptDriver();
  const open = vi.spyOn(driver, "open");
  const first = Promise.withResolvers<JsonObject>();
  const both = Promise.withResolvers<undefined>();
  const seen: JsonObject[] = [];
  const released = vi.fn((reply: JsonObject) => {
    first.resolve({ id: 1 });
    return Promise.resolve(reply);
  });
  const engine = engineFor(
    [parent, nested],
    [
      {
        contract,
        async execute(input, signal) {
          seen.push(input);
          if (seen.length === 2) {
            both.resolve(undefined);
          }
          await both.promise;
          // Worker startup order can differ from the order of the two opens.
          const child = open.mock.calls.filter(([, contract]) => contract.name === "nested");
          return signal === child[0]?.[2].signal ? first.promise : { id: 2 };
        },
      },
      { contract: { ...contract, name: "release-first" }, execute: released },
    ],
    driver,
  );
  await expect(engine.invoke("root", { id: 7 })).resolves.toMatchObject({
    output: { replies: [{ id: 1 }, { id: 2 }] },
  });
  expect(released).toHaveBeenCalledExactlyOnceWith({ id: 2 }, expect.any(AbortSignal));
  expect(seen).toEqual([{ id: 7 }, { id: 7 }]);
  expect(new Set(open.mock.calls.map(([, , invocation]) => invocation)).size).toBe(3);
});

test("unbound names cannot dispatch, and a granted prototype-shaped alias works", async () => {
  const execute = vi.fn<HostTool["execute"]>().mockResolvedValue({ id: 5 });
  const root = task("root", "export default (input, {tools}) => tools[input.name]({id: 1})", {
    tools: [{ ...lookup, alias: "__proto__" }],
  });
  const engine = engineFor([root], [{ contract, execute }]);
  for (const name of [lookup.target, "read", "constructor"]) {
    await expect(engine.invoke("root", { name })).rejects.toMatchObject({ code: codes.internal });
  }
  expect(execute).not.toHaveBeenCalled();
  await expect(engine.invoke("root", { name: "__proto__" })).resolves.toMatchObject({ output: { id: 5 } });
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
  const engine = engineFor([root, nested], [{ contract, execute }]);
  await expect(engine.invoke("root", {})).rejects.toMatchObject({ code: codes.invalid });
  await expect(engine.invoke("root", { id: 1 })).rejects.toMatchObject({
    code: codes.tool,
    message: "Task invocation failed: tool",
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
  const engine = engineFor([root, invalid, old]);
  await expect(engine.invoke("old", {})).rejects.toMatchObject({ code: codes.unavailable });
  for (const name of ["invalid", "root"]) {
    await expect(engine.invoke(name, {})).rejects.toMatchObject({ code: codes.invalid });
  }
});
