import { setImmediate } from "node:timers/promises";

import { expect, type MockInstance, test, vi } from "vitest";

import { codes, type HostTool, type JsonObject, type TaskDriver } from "@quasit/core";
import { createTypeScriptDriver } from "@quasit/driver-typescript";

import { callsOf } from "../../../core/test/support/recording/observations.js";
import { evaluatorFor } from "../support/evaluation.js";
import { contract, lookup, task } from "../support/tasks.js";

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
  const { start, evaluate } = evaluatorFor([root, nested], [{ contract, execute }]);
  const controller = new AbortController();
  const { result, records } = start("root", input, { signal: controller.signal });
  const signal = await entered.promise;
  try {
    controller.abort();
    await expect(result).rejects.toMatchObject({ code: codes.cancelled });
    expect(signal.aborted).toBe(true);
  } finally {
    late.resolve({ id: 99 });
  }
  expect(execute).toHaveBeenCalledTimes(1);
  expect(callsOf(records, lookup.target)).toMatchObject([{ issue: { step: { subject: lookup } }, answer: undefined }]);
  await expect(evaluate("root", input)).resolves.toEqual(input);
  expect(execute.mock.calls.map(([args]) => args)).toEqual([input, input, input]);
});

/** The one execution that the driver opened. */
async function openedBy(open: MockInstance<TaskDriver["open"]>) {
  const [opened] = open.mock.results;
  if (opened?.type !== "return") {
    throw new Error("Missing execution");
  }
  return opened.value;
}

test("cancellation releases the caller but drains the host before the execution is disposed", async () => {
  const driver = createTypeScriptDriver();
  const entered = Promise.withResolvers<undefined>();
  const late = Promise.withResolvers<JsonObject>();
  const execute = vi.fn<HostTool["execute"]>(() => {
    entered.resolve(undefined);
    return late.promise;
  });
  const root = task("root", read, { tools: [lookup] });
  const { start } = evaluatorFor([root], [{ contract, execute }], driver);
  const open = vi.spyOn(driver, "open");
  const controller = new AbortController();
  const { result, settled } = start("root", input, { signal: controller.signal });
  await entered.promise;
  const dispose = vi.spyOn(await openedBy(open), "dispose");
  controller.abort();
  try {
    await expect(result).rejects.toMatchObject({ code: codes.cancelled });
    expect(dispose).not.toHaveBeenCalled();
  } finally {
    late.resolve(input);
    await settled;
  }
  expect(dispose).toHaveBeenCalledOnce();
  expect(execute).toHaveBeenCalledOnce();
});

test.each(["resolves", "rejects"])("a run settles only once the disposal of its task %s", async how => {
  const driver = createTypeScriptDriver();
  const disposing = Promise.withResolvers<undefined>();
  const held = Promise.withResolvers<undefined>();
  const open = driver.open.bind(driver);
  vi.spyOn(driver, "open").mockImplementation(async (...opening) => {
    const execution = await open(...opening);
    const dispose = async () => {
      disposing.resolve(undefined);
      await held.promise;
      await execution.dispose();
    };
    return { ...execution, dispose };
  });
  const { start, onCleanupError } = evaluatorFor([task("root", "export default input => input")], [], driver);
  const { result, settled } = start("root", input);
  const ended = vi.fn();
  void settled.then(ended);
  await disposing.promise;
  await expect(result).resolves.toEqual(input);
  await setImmediate();
  expect(ended).not.toHaveBeenCalled();
  const failure = new Error("The worker is still running");
  if (how === "rejects") {
    held.reject(failure);
  } else {
    held.resolve(undefined);
  }
  await settled;
  await expect(result).resolves.toEqual(input);
  expect(onCleanupError.mock.calls).toEqual(how === "rejects" ? [[failure]] : []);
});

test("shutdown stops a running worker, and disposed executions cannot be reused", async () => {
  const driver = createTypeScriptDriver();
  const open = vi.spyOn(driver, "open");
  const root = task("root", read, { tools: [lookup] });
  const entered = Promise.withResolvers<undefined>();
  const execute = vi.fn<HostTool["execute"]>((_, signal) => {
    entered.resolve(undefined);
    return untilCancelled(input, signal);
  });
  const { evaluate } = evaluatorFor([root], [{ contract, execute }], driver);
  const running = expect(evaluate("root", input)).rejects.toMatchObject({ code: codes.cancelled });
  await entered.promise;
  const execution = await openedBy(open);
  await driver.close();
  await running;
  await expect(execution.run(input)).rejects.toMatchObject({ code: codes.closed });
  await expect(evaluate("root", input)).rejects.toMatchObject({ code: codes.closed });
  expect(execute).toHaveBeenCalledTimes(1);
});

test.each([
  [{ timeoutMs: 0 }, codes.timeout],
  [{ maxToolCalls: 0 }, codes.limit],
  [{ maxDepth: 0 }, codes.limit],
  [{ maxConcurrency: 0 }, codes.limit],
  [{ maxBytes: 0 }, codes.limit],
  [{ maxBytes: 15 }, codes.limit],
] as const)("applies %o before any dispatch", async (limits, code) => {
  const execute = vi.fn<HostTool["execute"]>().mockResolvedValue(input);
  const { evaluate } = evaluatorFor([task("root", read, { tools: [lookup], limits })], [{ contract, execute }]);
  await expect(evaluate("root", input)).rejects.toMatchObject({ code });
  expect(execute).not.toHaveBeenCalled();
});

test("counts UTF-8 bytes across input, arguments, replies and output", async () => {
  const reply = { id: "夏" };
  const execute = vi.fn<HostTool["execute"]>().mockResolvedValue(reply);
  const total = 2 * (Buffer.byteLength(JSON.stringify(input)) + Buffer.byteLength(JSON.stringify(reply)));
  const roots = [total, total - 1, total / 2].map(maxBytes =>
    task(String(maxBytes), read, { tools: [lookup], limits: { maxBytes } }),
  );
  const { evaluate } = evaluatorFor(roots, [{ contract: { ...contract, output: { type: "object" } }, execute }]);
  await expect(evaluate(String(total), input)).resolves.toEqual(reply);
  for (const maxBytes of [total - 1, total / 2]) {
    await expect(evaluate(String(maxBytes), input)).rejects.toMatchObject({ code: codes.limit });
  }
  expect(execute).toHaveBeenCalledTimes(3);
});

test("lets the task catch the refusal of a call past its budget, made together with the one that runs", async () => {
  const request = `export default async (input, {tools}) => {
    try { await Promise.all([tools.read(input), tools.read(input)]); }
    catch { return input; }
    return tools.read(input);
  }`;
  const execute = vi.fn<HostTool["execute"]>().mockResolvedValue(input);
  const { start } = evaluatorFor(
    [task("count", request, { tools: [lookup], limits: { maxToolCalls: 1 } })],
    [{ contract, execute }],
  );
  const { result, records } = start("count", input);
  await expect(result).resolves.toEqual(input);
  expect(execute).toHaveBeenCalledOnce();
  expect(callsOf(records, lookup.target).map(({ answer }) => answer?.body)).toMatchObject([
    { status: "succeeded" },
    { status: "failed", error: codes.limit },
  ]);
});

test.each([
  [500, 5000],
  [5000, 500],
])("honors the tighter deadline for task %i and driver %i", async (taskMs, hostMs) => {
  const root = task("root", read, { tools: [lookup], limits: { timeoutMs: taskMs } });
  const execute = vi.fn(untilCancelled);
  const { evaluate } = evaluatorFor([root], [{ contract, execute }], createTypeScriptDriver({ timeoutMs: hostMs }));
  await expect(evaluate("root", input)).rejects.toMatchObject({ code: codes.timeout });
  expect(execute).toHaveBeenCalledExactlyOnceWith(input, expect.objectContaining({ aborted: true }));
});

test("CPU exhaustion is a typed limit and a zero-call task can still compute", async () => {
  const root = task("root", "export default input => { if (input.spin) while (true) {} return input; }", {
    limits: { maxToolCalls: 0 },
  });
  const { evaluate } = evaluatorFor([root], [], createTypeScriptDriver({ cpuMs: 100 }));
  await expect(evaluate("root", { spin: true })).rejects.toMatchObject({ code: codes.limit });
  await expect(evaluate("root", input)).resolves.toEqual(input);
});
