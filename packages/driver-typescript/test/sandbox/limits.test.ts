import { getEventListeners } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

import { expect, test, vi } from "vitest";

import { runSandbox } from "@quasit/driver-typescript";

async function verifyRecovery() {
  await expect(runSandbox({ source: "export default x => x", input: 42 })).resolves.toBe(42);
}

test.each(["while (true) {}", "while (true) await null"])("active budget stops %s", async loop => {
  const result = runSandbox({
    source: `export default async () => { ${loop} }`,
    input: null,
    limits: { cpuMs: 50, timeoutMs: 3000 },
  });
  await expect(result).rejects.toMatchObject({ code: "cpu" });
  await verifyRecovery();
});

test("memory limit applies to guest allocations and a larger heap runs the same code", async () => {
  const source = "export default () => new ArrayBuffer(4 * 1024 * 1024).byteLength";
  const input = null;
  await expect(runSandbox({ source, input, limits: { memoryBytes: 1024 * 1024 } })).rejects.toMatchObject({
    code: "execution",
  });
  await expect(runSandbox({ source, input })).resolves.toBe(4 * 1024 * 1024);
});

test("idle waits count against the deadline but spare the active budget", async () => {
  const result = runSandbox({
    source: "export default (_, {tools}) => tools.wait({})",
    input: {},
    tools: { wait: () => delay(300, true) },
    limits: { cpuMs: 200, timeoutMs: 3000 },
  });
  await expect(result).resolves.toBe(true);
});

test("deadline revokes a pending call even when the callback ignores cancellation", async () => {
  const pending = Promise.withResolvers<null>();
  let revoked = false;
  const again = vi.fn(() => null);
  const result = runSandbox({
    source: "export default async (_, {tools}) => { await tools.wait({}); return tools.again({}); }",
    input: null,
    tools: {
      wait(_, signal) {
        signal.addEventListener("abort", () => {
          revoked = true;
        });
        return pending.promise;
      },
      again,
    },
    limits: { timeoutMs: 500 },
  });
  await expect(result).rejects.toMatchObject({ code: "timeout" });
  expect(revoked).toBe(true);
  pending.resolve(null);
  await verifyRecovery();
  expect(again).not.toHaveBeenCalled();
});

test.each(["while (true) {}", "await pending"])("host abort terminates %s and releases resources", async body => {
  const cancel = new AbortController();
  const started = Promise.withResolvers<AbortSignal>();
  const result = runSandbox({
    source: `export default async (_, {tools}) => { const pending = tools.wait({}); ${body} }`,
    input: {},
    signal: cancel.signal,
    tools: {
      wait(_, signal) {
        started.resolve(signal);
        return Promise.withResolvers<null>().promise;
      },
    },
  });
  const signal = await started.promise;
  expect(signal.aborted).toBe(false);
  cancel.abort();
  await expect(result).rejects.toMatchObject({ code: "cancelled" });
  expect(signal.aborted).toBe(true);
  expect(getEventListeners(cancel.signal, "abort")).toHaveLength(0);
  await verifyRecovery();
});

test("success revokes unfinished calls and removes the host listener", async () => {
  const cancel = new AbortController();
  const started = Promise.withResolvers<AbortSignal>();
  const result = runSandbox({
    source: "export default (_, {tools}) => { tools.wait({}); return 1; }",
    input: {},
    signal: cancel.signal,
    tools: {
      wait(_, signal) {
        started.resolve(signal);
        return Promise.withResolvers<null>().promise;
      },
    },
  });
  await expect(result).resolves.toBe(1);
  expect((await started.promise).aborted).toBe(true);
  expect(getEventListeners(cancel.signal, "abort")).toHaveLength(0);
});

test("pre-cancelled and invalid limits never start guest work", async () => {
  const start = vi.fn(() => true);
  const job = { source: "export default (_, {tools}) => tools.start({})", input: {}, tools: { start } };
  await expect(runSandbox({ ...job, signal: AbortSignal.abort() })).rejects.toMatchObject({ code: "cancelled" });
  for (const limits of [
    { cpuMs: NaN },
    { timeoutMs: 0 },
    { memoryBytes: 2 ** 32 },
    { maxCalls: -1 },
    { maxCalls: 1.5 },
    { maxToolBytes: -1 },
  ]) {
    await expect(runSandbox({ ...job, limits })).rejects.toMatchObject({ code: "invalid" });
  }
  expect(start).not.toHaveBeenCalled();
});
