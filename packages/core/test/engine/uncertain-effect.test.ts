import { afterEach, expect, it, vi } from "vitest";

import { codes, type Invocation, type JsonObject, ToolError } from "@quasit/core";

import { fixture } from "../support/served/budget.js";

afterEach(() => {
  vi.useRealTimers();
});

it("reports an uncertain write once, rejects late output and revokes every handle", async () => {
  const entered = Promise.withResolvers<AbortSignal>();
  const reply = Promise.withResolvers<JsonObject>();
  const controller = new AbortController();
  const onUncertainEffect = vi.fn(() => {
    throw new Error("observer");
  });
  const handles: Invocation[] = [];
  const { engine, write, dispose } = fixture((handle, name) => {
    handles.push(handle);
    return handle.call(name === "root" ? "child" : "write", {});
  });
  write.mockImplementationOnce((_, signal) => {
    entered.resolve(signal);
    return reply.promise;
  });
  const running = engine.invoke("root", {}, { signal: controller.signal, onUncertainEffect });
  const signal = await entered.promise;
  controller.abort("private");
  await expect(running).rejects.toMatchObject({ code: codes.cancelled, message: "Invocation cancelled" });
  expect(signal.aborted).toBe(true);
  expect(onUncertainEffect).toHaveBeenCalledExactlyOnceWith({ alias: "write", target: "storage/write" });
  for (const handle of handles) {
    expect(handle.signal.aborted).toBe(true);
    await expect(handle.call("write", {})).rejects.toMatchObject({ code: codes.tool });
  }
  const closing = engine.close();
  reply.resolve({ done: true });
  await closing;
  expect(dispose).toHaveBeenCalledTimes(2);
  expect(write).toHaveBeenCalledOnce();
});

it("preserves a validated result and completed write if cancellation arrives during disposal", async () => {
  const entered = Promise.withResolvers<undefined>();
  const finish = Promise.withResolvers<undefined>();
  const onUncertainEffect = vi.fn();
  const { engine, dispose, write } = fixture(({ call }) => call("write", { done: true }));
  dispose.mockImplementationOnce(() => {
    entered.resolve(undefined);
    return finish.promise;
  });
  const running = engine.invoke("root", {}, { onUncertainEffect });
  await entered.promise;
  const closing = engine.close({ cancel: true });
  finish.resolve(undefined);
  await expect(running).resolves.toMatchObject({ output: { done: true } });
  await closing;
  expect(onUncertainEffect).not.toHaveBeenCalled();
  expect(write).toHaveBeenCalledOnce();
});

it.each([true, false])("reports a write crossing the deadline before timers run (throw=%s)", async fail => {
  vi.useFakeTimers();
  const onUncertainEffect = vi.fn();
  const { engine, write } = fixture(({ call }) => call("write", {}), { timeoutMs: 50 });
  write.mockImplementationOnce(() => {
    vi.spyOn(performance, "now").mockReturnValue(100);
    if (fail) {
      throw new Error("unknown write result");
    }
    return Promise.resolve({ receipt: 17 });
  });
  try {
    await expect(engine.invoke("root", {}, { onUncertainEffect })).rejects.toMatchObject({ code: codes.timeout });
    expect(onUncertainEffect).toHaveBeenCalledExactlyOnceWith({ alias: "write", target: "storage/write" });
  } finally {
    vi.restoreAllMocks();
    await engine.close();
  }
});

it("inherits the exact parent deadline across a fractional millisecond", async () => {
  vi.useFakeTimers();
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  const onUncertainEffect = vi.fn();
  const { engine, write } = fixture(
    (handle, name) => {
      if (name === "root") {
        clock.mockReturnValue(0.4);
      }
      return handle.call(name === "root" ? "child" : "write", {});
    },
    { timeoutMs: 100 },
  );
  write.mockImplementationOnce(() => {
    clock.mockReturnValue(100.2);
    return Promise.resolve({});
  });
  try {
    await expect(engine.invoke("root", {}, { onUncertainEffect })).rejects.toMatchObject({ code: codes.timeout });
    expect(onUncertainEffect).toHaveBeenCalledOnce();
  } finally {
    clock.mockRestore();
    await engine.close();
  }
});

it("reports no uncertain write when the answer is over the byte budget, as an error or an output", async () => {
  const text = "z".repeat(64);
  for (const answer of [() => Promise.reject(new ToolError(text)), () => Promise.resolve({ text })]) {
    const onUncertainEffect = vi.fn();
    const { engine, write } = fixture(({ call }) => call("write", {}), { maxBytes: 32 });
    write.mockImplementationOnce(answer);
    await expect(engine.invoke("root", {}, { onUncertainEffect })).rejects.toMatchObject({ code: codes.limit });
    expect(onUncertainEffect).not.toHaveBeenCalled();
    await engine.close();
  }
});
