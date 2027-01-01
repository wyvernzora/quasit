import { expect, test, vi } from "vitest";

import { codes, type HostTool, type JsonObject, type TaskLimits } from "@quasit/core";
import { createTypeScriptDriver } from "@quasit/driver-typescript";

import { evaluatorFor } from "../support/evaluation.js";
import { contract, lookup, task } from "../support/tasks.js";

const mib = 1024 * 1024;
const nativeLimit = { code: codes.limit, message: "Task failed: root" };
const object = { type: "object" };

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
  return { ...evaluatorFor([root], [host], driver, limits), execute };
}

const thousand = "for (let i = 0; i < 1000; i++) await tools.read({}); return {};";

test("1,000 sequential calls succeed under the default limits", async () => {
  const { evaluate, execute } = defaults(thousand);
  await expect(evaluate("root", {})).resolves.toEqual({});
  expect(execute).toHaveBeenCalledTimes(1000);
});

test("a driver maxCalls below the invocation's budget is the cap that applies", async () => {
  const { evaluate, execute } = defaults(thousand, {}, {}, createTypeScriptDriver({ maxCalls: 3 }));
  await expect(evaluate("root", {})).rejects.toMatchObject(nativeLimit);
  expect(execute).toHaveBeenCalledTimes(3);
});

test("a driver maxToolBytes below the invocation's byte budget is the total that applies", async () => {
  const body = `const large = { x: "x".repeat(${String(mib - 16)}) };
    for (let i = 0; i < 3; i++) await tools.read(large);
    return {};`;
  const { evaluate, execute } = defaults(body, {}, {}, createTypeScriptDriver({ maxToolBytes: 2 * mib }));
  await expect(evaluate("root", {})).rejects.toMatchObject(nativeLimit);
  expect(execute).toHaveBeenCalledTimes(2);
});

test("the task can catch the engine's refusal of the first call past the budget, but not of the next", async () => {
  const { evaluate, execute } = defaults(
    `for (let i = 0; i < 5; i++) await tools.read({});
    try { await tools.read({}); } catch (e) { if (!input.again) return { refused: e.code }; }
    try { await tools.read({}); } catch { return { caught: true }; }`,
    { maxToolCalls: 5 },
  );
  await expect(evaluate("root", {})).resolves.toEqual({ refused: codes.limit });
  await expect(evaluate("root", { again: true })).rejects.toMatchObject(nativeLimit);
  expect(execute).toHaveBeenCalledTimes(10);
});

test.each(["arguments", "replies"])(
  "under the default limits a task's tool %s can total more than 4 MiB",
  async direction => {
    const { evaluate, execute } = defaults(
      `const large = { x: "x".repeat(${String(mib - 16)}) };
    for (let i = 0; i < 5; i++) await tools.read(input.arguments ? large : {});
    return {};`,
      {},
      direction === "replies" ? { x: "x".repeat(mib - 16) } : {},
    );
    await expect(evaluate("root", { arguments: direction === "arguments" })).resolves.toEqual({});
    expect(execute).toHaveBeenCalledTimes(5);
  },
);

test("arguments of calls the engine refuses still count toward the byte budget in the sandbox", async () => {
  const { evaluate, execute } = defaults(
    `const x = "x".repeat(1048000);
    for (let i = 0; i < 4; i++) try { await tools.read({ x }); } catch {}
    return {};`,
    { maxDepth: 0, maxBytes: 2 * mib },
  );
  await expect(evaluate("root", {})).rejects.toMatchObject(nativeLimit);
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
  const { evaluate } = evaluatorFor([parent, child], [host], createTypeScriptDriver(), { maxBytes: 64 });
  await expect(evaluate("root", {})).rejects.toMatchObject(nativeLimit);
  expect(execute).not.toHaveBeenCalled();
});
