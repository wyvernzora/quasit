import { expect, test, vi } from "vitest";

import { codes, type HostTool, type JsonObject, type TaskLimits } from "@quasit/core";
import { createTypeScriptDriver } from "@quasit/driver-typescript";

import { task, contract, engineFor, lookup } from "../support/tasks.js";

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

/** A task under the engine's and the driver's default limits, unless `limits` lowers the engine's. */
function defaults(
  body: string,
  limits: Partial<TaskLimits> = {},
  reply: JsonObject = {},
  driver = createTypeScriptDriver(),
) {
  const source = `export default async (input, {tools}) => { ${body} }`;
  const execute = vi.fn<HostTool["execute"]>().mockResolvedValue(reply);
  const host = { contract: { ...contract, input: object, output: object }, execute };
  const root = task("root", source, { tools: [lookup] });
  return { engine: engineFor([root], [host], driver, limits), execute };
}

const thousand = "for (let i = 0; i < 1000; i++) await tools.read({}); return {};";

test("1,000 sequential calls succeed under the default limits", async () => {
  const { engine, execute } = defaults(thousand);
  await expect(engine.invoke("root", {})).resolves.toMatchObject({ output: {} });
  expect(execute).toHaveBeenCalledTimes(1000);
});

test("under maxToolCalls of 5 the sixth call fails the task with limit after five reached the tool", async () => {
  const { engine, execute } = defaults(thousand, { maxToolCalls: 5 });
  await expect(engine.invoke("root", {})).rejects.toMatchObject({ code: codes.limit });
  expect(execute).toHaveBeenCalledTimes(5);
});

test.each([Infinity, 200000.5])("a driver maxCalls of %s is refused as invalid", async maxCalls => {
  const { engine, execute } = defaults(thousand, {}, {}, createTypeScriptDriver({ maxCalls }));
  await expect(engine.invoke("root", {})).rejects.toMatchObject({ code: codes.invalid });
  expect(execute).not.toHaveBeenCalled();
});

test("a driver maxCalls below the invocation's budget is the cap that applies", async () => {
  const { engine, execute } = defaults(thousand, {}, {}, createTypeScriptDriver({ maxCalls: 3 }));
  await expect(engine.invoke("root", {})).rejects.toMatchObject(nativeLimit);
  expect(execute).toHaveBeenCalledTimes(3);
});

test.each([Infinity])("a driver maxToolBytes of %s is refused as invalid", async maxToolBytes => {
  const { engine, execute } = defaults(thousand, {}, {}, createTypeScriptDriver({ maxToolBytes }));
  await expect(engine.invoke("root", {})).rejects.toMatchObject({ code: codes.invalid });
  expect(execute).not.toHaveBeenCalled();
});

test("a driver maxToolBytes below the invocation's byte budget is the total that applies", async () => {
  const body = `const large = { x: "x".repeat(${String(mib - 16)}) };
    for (let i = 0; i < 3; i++) await tools.read(large);
    return {};`;
  const { engine, execute } = defaults(body, {}, {}, createTypeScriptDriver({ maxToolBytes: 2 * mib }));
  await expect(engine.invoke("root", {})).rejects.toMatchObject(nativeLimit);
  expect(execute).toHaveBeenCalledTimes(2);
});

test("the task can catch the engine's refusal of the first call past the budget, but not of the next", async () => {
  const { engine, execute } = defaults(
    `for (let i = 0; i < 5; i++) await tools.read({});
    try { await tools.read({}); } catch (e) { if (!input.again) return { refused: e.code }; }
    try { await tools.read({}); } catch { return { caught: true }; }`,
    { maxToolCalls: 5 },
  );
  await expect(engine.invoke("root", {})).resolves.toMatchObject({ output: { refused: codes.limit } });
  await expect(engine.invoke("root", { again: true })).rejects.toMatchObject(nativeLimit);
  expect(execute).toHaveBeenCalledTimes(10);
});

test.each(["arguments", "replies"])(
  "under the default limits a task's tool %s can total more than 4 MiB",
  async direction => {
    const { engine, execute } = defaults(
      `const large = { x: "x".repeat(${String(mib - 16)}) };
    for (let i = 0; i < 5; i++) await tools.read(input.arguments ? large : {});
    return {};`,
      {},
      direction === "replies" ? { x: "x".repeat(mib - 16) } : {},
    );
    await expect(engine.invoke("root", { arguments: direction === "arguments" })).resolves.toMatchObject({
      output: {},
    });
    expect(execute).toHaveBeenCalledTimes(5);
  },
);

test("arguments of calls the engine refuses still count toward the byte budget in the sandbox", async () => {
  const { engine, execute } = defaults(
    `const x = "x".repeat(1048000);
    for (let i = 0; i < 4; i++) try { await tools.read({ x }); } catch {}
    return {};`,
    { maxDepth: 0, maxBytes: 2 * mib },
  );
  await expect(engine.invoke("root", {})).rejects.toMatchObject(nativeLimit);
  expect(execute).not.toHaveBeenCalled();
});

test("an argument a child sends past the run's byte budget fails the whole run, even when its parent catches", async () => {
  const execute = vi.fn<HostTool["execute"]>().mockResolvedValue({});
  const host = { contract: { ...contract, input: object, output: object }, execute };
  const parent = task(
    "root",
    "export default async (input, {tools}) => { try { return await tools.child({}); } catch (e) { return { caught: e.code }; } }",
    { tools: [{ alias: "child", target: "child" }] },
  );
  const child = task("child", "export default (input, {tools}) => tools.read({ text: 'x'.repeat(89) })", {
    tools: [lookup],
  });
  const engine = engineFor([parent, child], [host], createTypeScriptDriver(), { maxBytes: 64 });
  await expect(engine.invoke("root", {})).rejects.toMatchObject(nativeLimit);
  expect(execute).not.toHaveBeenCalled();
});

test("a task catches the engine's refusal of a call whose argument is larger than the byte budget left", async () => {
  const { engine, execute } = defaults(
    "try { await tools.read({ text: 'x'.repeat(89) }); return {}; } catch (e) { return { refused: e.code }; }",
    { maxToolCalls: 0, maxBytes: 64 },
  );
  await expect(engine.invoke("root", {})).resolves.toMatchObject({ output: { refused: codes.limit } });
  expect(execute).not.toHaveBeenCalled();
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
  for (const input of [large, {}, { output: true }, { reply: true }]) {
    await expect(engine.invoke("root", input)).rejects.toMatchObject(nativeLimit);
  }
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
