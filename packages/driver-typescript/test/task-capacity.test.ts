import { expect, test, vi } from "vitest";

import { codes, type HostTool, type JsonObject } from "@quasit/core";
import { createTypeScriptDriver } from "@quasit/driver-typescript";

import { task, contract, engineFor, lookup } from "./tasks.js";

const mib = 1024 * 1024;
const limits = { maxToolCalls: 200, maxBytes: 16 * mib };
const nativeLimit = { code: codes.limit, message: "Task invocation failed: limit" };
const object = { type: "object" };

function setup(body: string, reply: JsonObject = {}) {
  const source = `export default async (input, {tools}) => { ${body} }`;
  const root = task("root", source, { tools: [lookup], limits });
  const execute = vi.fn<HostTool["execute"]>().mockResolvedValue(reply);
  const host = { contract: { ...contract, input: object, output: object }, execute };
  const driver = createTypeScriptDriver({ cpuMs: 3000, memoryBytes: 32 * mib });
  return { engine: engineFor([root], [host], driver, limits), execute };
}

test("the 129th call exceeds the sandbox limit even when the invocation allows 200", async () => {
  const { engine, execute } = setup("for (let i = 0; i < 129; i++) await tools.read({}); return {};");
  await expect(engine.invoke("root", {})).rejects.toMatchObject(nativeLimit);
  expect(execute).toHaveBeenCalledTimes(128);
});

test("distinguishes oversized JSON messages from malformed tool arguments", async () => {
  const large = { x: "夏".repeat(350000) };
  const { engine, execute } = setup(
    `
    if (input.invalid) return tools.read([]);
    if (input.reply) return tools.read({});
    const payload = { x: "x".repeat(1048576), tail: 1 };
    return input.output ? payload : tools.read(payload);
  `,
    large,
  );
  await expect(engine.invoke("root", { invalid: true })).rejects.toMatchObject({ code: codes.invalid });
  for (const input of [large, {}, { output: true }, { reply: true }])
    await expect(engine.invoke("root", input)).rejects.toMatchObject(nativeLimit);
  expect(execute).toHaveBeenCalledTimes(1);
});

test("a child of a saturated parent can call while its sibling holds the parent's last slot", async () => {
  const root = task(
    "root",
    `export default async (input, {tools}) => {
    const [, child] = await Promise.all([tools.hold(input), tools.child(input)]);
    return child;
  }`,
    {
      tools: [
        { alias: "hold", target: "hold" },
        { alias: "child", target: "nested" },
      ],
    },
  );
  const nested = task("nested", "export default (input, {tools}) => tools.read(input)", { tools: [lookup] });
  const release = Promise.withResolvers<JsonObject>();
  const hold = { contract: { ...contract, name: "hold" }, execute: () => release.promise };
  // The sibling finishes only after the child's own call has run.
  const execute = vi.fn<HostTool["execute"]>(input => {
    release.resolve(input);
    return Promise.resolve({ id: 2 });
  });
  const engine = engineFor([root, nested], [hold, { contract, execute }], createTypeScriptDriver(), {
    maxConcurrency: 2,
  });
  await expect(engine.invoke("root", { id: 1 })).resolves.toMatchObject({ output: { id: 2 } });
  expect(execute).toHaveBeenCalledOnce();
});

test("calls past the concurrency limit wait for a slot instead of failing", async () => {
  const source = `export default async (input, {tools}) => {
    await Promise.all([tools.read(input), tools.read(input), tools.read(input)]);
    return input;
  }`;
  let active = 0;
  let peak = 0;
  const execute = vi.fn<HostTool["execute"]>(async input => {
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, 5));
    active--;
    return input;
  });
  const root = task("root", source, { tools: [lookup], limits: { maxConcurrency: 1 } });
  const engine = engineFor([root], [{ contract, execute }]);
  await expect(engine.invoke("root", { id: 1 })).resolves.toMatchObject({ output: { id: 1 } });
  expect(execute).toHaveBeenCalledTimes(3);
  expect(peak).toBe(1);
});
