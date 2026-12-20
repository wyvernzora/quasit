import { expect, test, vi } from "vitest";

import { codes, type HostTool, type JsonObject } from "@quasit/core";
import { createTypeScriptRuntime } from "@quasit/sandbox";

import { task, contract, engineFor, lookup } from "./tasks.js";

const read = "export default (input, {tools}) => tools.read(input)";
const input = { id: 1 };

function untilCancelled(_: JsonObject, signal: AbortSignal) {
  return new Promise<JsonObject>(resolve => {
    signal.addEventListener("abort", () => {
      resolve(input);
    });
  });
}

test("cancellation revokes nested calls, drains a late reply and leaves the next run usable", async () => {
  const root = task("root", "export default (input, {tools}) => tools.child(input)", {
    tools: [{ alias: "child", target: "nested" }],
  });
  const nested = task(
    "nested",
    `export default async (input, { tools }) => {
    const reply = await tools.read(input);
    return tools.read(reply);
  }`,
    { tools: [lookup] },
  );
  const entered = Promise.withResolvers<AbortSignal>();
  const late = Promise.withResolvers<JsonObject>();
  const execute = vi
    .fn<HostTool["execute"]>()
    .mockImplementationOnce((_, signal) => {
      entered.resolve(signal);
      return late.promise;
    })
    .mockResolvedValue(input);
  const engine = engineFor([root, nested], [{ contract, execute }]);
  const controller = new AbortController();
  const onUncertainEffect = vi.fn();
  const running = engine.invoke("root", input, { signal: controller.signal, onUncertainEffect });
  const signal = await entered.promise;
  try {
    controller.abort();
    await expect(running).rejects.toMatchObject({ code: codes.cancelled });
    expect(signal.aborted).toBe(true);
    expect(onUncertainEffect).toHaveBeenCalledExactlyOnceWith(lookup);
  } finally {
    late.resolve({ id: 99 });
  }
  expect(execute).toHaveBeenCalledTimes(1);
  await expect(engine.invoke("root", input)).resolves.toMatchObject({ output: input });
  expect(execute.mock.calls.map(([args]) => args)).toEqual([input, input, input]);
});

test("a successful return revokes an unawaited call before its reply can trigger a second effect", async () => {
  const root = task(
    "root",
    `export default (input, { tools }) => {
      tools.read(input).then(reply => tools.read(reply));
      return input;
    }`,
    { tools: [lookup] },
  );
  const execute = vi.fn(untilCancelled);
  const engine = engineFor([root], [{ contract, execute }]);
  await expect(engine.invoke("root", input)).resolves.toMatchObject({ output: input });
  expect(execute).toHaveBeenCalledExactlyOnceWith(input, expect.objectContaining({ aborted: true }));
});

test("engine cancellation releases the caller but drains the host before disposal and runtime close", async () => {
  const runtime = createTypeScriptRuntime();
  const close = vi.spyOn(runtime, "close");
  const entered = Promise.withResolvers<undefined>();
  const late = Promise.withResolvers<JsonObject>();
  const execute = vi.fn<HostTool["execute"]>(() => {
    entered.resolve(undefined);
    return late.promise;
  });
  const root = task("root", read, { tools: [lookup] });
  const engine = engineFor([root], [{ contract, execute }], runtime);
  const open = vi.spyOn(runtime, "open");
  const running = engine.invoke("root", input);
  await entered.promise;
  const opened = open.mock.results[0];
  if (opened?.type !== "return") throw new Error("Missing execution");
  const dispose = vi.spyOn(await opened.value, "dispose");
  const closing = engine.close({ cancel: true });
  try {
    await expect(running).rejects.toMatchObject({ code: codes.cancelled });
    expect(dispose).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  } finally {
    late.resolve(input);
    await closing;
  }
  expect(dispose).toHaveBeenCalledOnce();
  expect(dispose).toHaveBeenCalledBefore(close);
  expect(execute).toHaveBeenCalledOnce();
});

test("shutdown stops a running worker, and disposed executions cannot be reused", async () => {
  const runtime = createTypeScriptRuntime();
  const open = vi.spyOn(runtime, "open");
  const root = task("root", read, { tools: [lookup] });
  const entered = Promise.withResolvers<undefined>();
  const execute = vi.fn<HostTool["execute"]>((_, signal) => {
    entered.resolve(undefined);
    return untilCancelled(input, signal);
  });
  const engine = engineFor([root], [{ contract, execute }], runtime);
  const running = expect(engine.invoke("root", input)).rejects.toMatchObject({ code: codes.cancelled });
  await entered.promise;
  const opened = open.mock.results[0];
  if (opened?.type !== "return") throw new Error("Missing execution");
  const execution = await opened.value;
  await runtime.close();
  await running;
  await expect(execution.run(input)).rejects.toMatchObject({ code: codes.closed });
  await expect(engine.invoke("root", input)).rejects.toMatchObject({ code: codes.closed });
  expect(execute).toHaveBeenCalledTimes(1);
});

test.each([
  [{ timeoutMs: 0 }, codes.timeout],
  [{ maxToolCalls: 0 }, codes.limit],
  [{ maxDepth: 0 }, codes.limit],
  [{ maxConcurrency: 0 }, codes.busy],
  [{ maxBytes: 0 }, codes.limit],
  [{ maxBytes: 15 }, codes.limit],
] as const)("applies %o before any dispatch", async (limits, code) => {
  const execute = vi.fn<HostTool["execute"]>().mockResolvedValue(input);
  const engine = engineFor([task("root", read, { tools: [lookup], limits })], [{ contract, execute }]);
  await expect(engine.invoke("root", input)).rejects.toMatchObject({ code });
  expect(execute).not.toHaveBeenCalled();
});

test("counts UTF-8 bytes across input, arguments, replies and output", async () => {
  const reply = { id: "夏" };
  const execute = vi.fn<HostTool["execute"]>().mockResolvedValue(reply);
  const total = 2 * (Buffer.byteLength(JSON.stringify(input)) + Buffer.byteLength(JSON.stringify(reply)));
  const roots = [total, total - 1, total / 2].map(maxBytes =>
    task(String(maxBytes), read, { tools: [lookup], limits: { maxBytes } }),
  );
  const engine = engineFor(roots, [{ contract: { ...contract, output: { type: "object" } }, execute }]);
  await expect(engine.invoke(String(total), input)).resolves.toMatchObject({ output: reply });
  for (const maxBytes of [total - 1, total / 2])
    await expect(engine.invoke(String(maxBytes), input)).rejects.toMatchObject({ code: codes.limit });
  expect(execute).toHaveBeenCalledTimes(3);
});

test("reserves a call before concurrent dispatch and prevents recovery from a denied call", async () => {
  const request = `export default async (input, {tools}) => {
    try { await Promise.all([tools.read(input), tools.read(input)]); }
    catch { return input; }
    return tools.read(input);
  }`;
  const execute = vi.fn(untilCancelled);
  const engine = engineFor(
    [
      task("count", request, { tools: [lookup], limits: { maxToolCalls: 1 } }),
      task("parallel", request, { tools: [lookup], limits: { maxConcurrency: 1 } }),
    ],
    [{ contract, execute }],
  );
  await expect(engine.invoke("count", input)).rejects.toMatchObject({ code: codes.limit });
  await expect(engine.invoke("parallel", input)).rejects.toMatchObject({ code: codes.busy });
  expect(execute).toHaveBeenCalledTimes(2);
});

test.each([
  [500, 5000],
  [5000, 500],
])("honors the tighter deadline for task %i and runtime %i", async (taskMs, hostMs) => {
  const root = task("root", read, { tools: [lookup], limits: { timeoutMs: taskMs } });
  const execute = vi.fn(untilCancelled);
  const engine = engineFor([root], [{ contract, execute }], createTypeScriptRuntime({ timeoutMs: hostMs }));
  await expect(engine.invoke("root", input)).rejects.toMatchObject({ code: codes.timeout });
  expect(execute).toHaveBeenCalledExactlyOnceWith(input, expect.objectContaining({ aborted: true }));
});

test("CPU exhaustion is a typed limit and a zero-call task can still compute", async () => {
  const root = task("root", "export default input => { if (input.spin) while (true) {} return input; }", {
    limits: { maxToolCalls: 0 },
  });
  const engine = engineFor([root], [], createTypeScriptRuntime({ cpuMs: 100 }));
  await expect(engine.invoke("root", { spin: true })).rejects.toMatchObject({ code: codes.limit });
  await expect(engine.invoke("root", input)).resolves.toMatchObject({ output: input });
});
