import { afterEach, expect, it, vi } from "vitest";

import { codes, type Execution, type Invocation, type JsonObject } from "@quasit/core";

import { fixture } from "../support/budget.js";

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

it("rejects a timed out provider promptly but drains its late reply before closing", async () => {
  vi.useFakeTimers();
  const provider = Promise.withResolvers<JsonObject>();
  const entered = Promise.withResolvers<Invocation>();
  const { engine, close, dispose } = fixture(
    handle => {
      handle.reserveModelRequest?.();
      entered.resolve(handle);
      return provider.promise;
    },
    { timeoutMs: 50 },
  );
  const running = expect(engine.invoke("root", {})).rejects.toMatchObject({ code: codes.timeout });
  const handle = await entered.promise;
  await vi.advanceTimersByTimeAsync(50);
  await running;
  expect(handle.signal.aborted).toBe(true);
  const closing = engine.close();
  expect(close).not.toHaveBeenCalled();
  expect(dispose).not.toHaveBeenCalled();
  provider.resolve({ late: true });
  await closing;
  expect(dispose).toHaveBeenCalledBefore(close);
});

it("a shorter child timeout wakes the parent but holds the slot until cleanup", async () => {
  vi.useFakeTimers();
  const entered = Promise.withResolvers<Invocation>();
  const provider = Promise.withResolvers<JsonObject>();
  const resumed = Promise.withResolvers<undefined>();
  const { engine, write } = fixture(
    async (handle, name) => {
      if (name === "child") {
        entered.resolve(handle);
        return provider.promise;
      }
      await expect(handle.call("child", {})).rejects.toMatchObject({ code: codes.timeout });
      const waiting = handle.call("write", {});
      resumed.resolve(undefined);
      await waiting;
      return { recovered: true };
    },
    { maxConcurrency: 1, timeoutMs: 500 },
    { timeoutMs: 20 },
  );
  const running = engine.invoke("root", {});
  const handle = await entered.promise;
  expect(handle.limits.timeoutMs).toBe(20);
  await vi.advanceTimersByTimeAsync(20);
  await resumed.promise;
  await vi.advanceTimersByTimeAsync(0);
  expect(write).not.toHaveBeenCalled();
  provider.resolve({});
  await expect(running).resolves.toMatchObject({ output: { recovered: true } });
  expect(write).toHaveBeenCalledOnce();
  await engine.close();
});

it("can cancel a draining engine while open is pending and disposes the late execution", async () => {
  const entered = Promise.withResolvers<AbortSignal>();
  const opening = Promise.withResolvers<Execution>();
  const run = vi.fn(() => Promise.resolve({}));
  const dispose = vi.fn(() => Promise.resolve());
  const { engine, open, close } = fixture(run);
  open.mockImplementationOnce((_, __, handle) => {
    entered.resolve(handle.signal);
    return opening.promise;
  });
  const running = engine.invoke("root", {});
  const signal = await entered.promise;
  const closing = engine.close();
  expect(signal.aborted).toBe(false);
  expect(engine.close({ cancel: true })).toBe(closing);
  await expect(running).rejects.toMatchObject({ code: codes.cancelled });
  expect(signal.aborted).toBe(true);
  expect(close).not.toHaveBeenCalled();
  opening.resolve({ run, dispose });
  await closing;
  expect(run).not.toHaveBeenCalled();
  expect(dispose).toHaveBeenCalledOnce();
  expect(dispose).toHaveBeenCalledBefore(close);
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

it("rejects already aborted work without opening a driver", async () => {
  const { engine, open } = fixture(() => Promise.resolve({}));
  await expect(engine.invoke("root", {}, { signal: AbortSignal.abort() })).rejects.toMatchObject({
    code: codes.cancelled,
  });
  expect(open).not.toHaveBeenCalled();
  await engine.close();
});

it("propagates child timeout while the engine keeps draining the provider", async () => {
  vi.useFakeTimers();
  const provider = Promise.withResolvers<JsonObject>();
  const entered = Promise.withResolvers<undefined>();
  const { engine, close } = fixture(
    (handle, name) => {
      if (name === "root") {
        return handle.call("child", {});
      }
      entered.resolve(undefined);
      return provider.promise;
    },
    { timeoutMs: 500 },
    { timeoutMs: 20 },
  );
  const running = expect(engine.invoke("root", {})).rejects.toMatchObject({ code: codes.timeout });
  await entered.promise;
  await vi.advanceTimersByTimeAsync(20);
  await running;
  const closing = engine.close();
  expect(close).not.toHaveBeenCalled();
  provider.resolve({});
  await closing;
  expect(close).toHaveBeenCalledOnce();
});

it("keeps a known result if the deadline interrupts disposal and still drains on close", async () => {
  vi.useFakeTimers();
  const finish = Promise.withResolvers<undefined>();
  const entered = Promise.withResolvers<undefined>();
  const { engine, dispose, close } = fixture(() => Promise.resolve({ receipt: 17 }), { timeoutMs: 50 });
  dispose.mockImplementationOnce(() => {
    entered.resolve(undefined);
    return finish.promise;
  });
  const running = engine.invoke("root", {});
  await entered.promise;
  await vi.advanceTimersByTimeAsync(50);
  await expect(running).resolves.toMatchObject({ output: { receipt: 17 } });
  const closing = engine.close();
  expect(close).not.toHaveBeenCalled();
  finish.resolve(undefined);
  await closing;
});

it.each(["run", "dispose"])(
  "charges the provider's final usage during %s while ignoring late progress",
  async phase => {
    vi.useFakeTimers();
    const entered = Promise.withResolvers<Invocation>();
    const reported = Promise.withResolvers<undefined>();
    const attempt = vi.fn();
    const onEvent = vi.fn();
    function report(handle: Invocation) {
      handle.emit({ type: "progress", text: "late" });
      handle.emit({ type: "usage", usage: { complete: false, input: 10 } });
      reported.resolve(undefined);
    }
    const { engine, dispose } = fixture(
      async (handle, name) => {
        if (name === "root") {
          await expect(handle.call("child", {})).rejects.toMatchObject({ code: codes.timeout });
          await reported.promise;
          handle.reserveModelRequest?.();
          attempt();
          return {};
        }
        handle.reserveModelRequest?.();
        entered.resolve(handle);
        await new Promise<undefined>(resolve => {
          handle.signal.addEventListener("abort", () => {
            resolve(undefined);
          });
        });
        if (phase === "run") {
          report(handle);
        }
        return {};
      },
      { maxTokens: 10 },
      { timeoutMs: 20 },
    );
    const running = expect(engine.invoke("root", {}, { onEvent })).rejects.toMatchObject({ code: codes.limit });
    const child = await entered.promise;
    if (phase === "dispose") {
      dispose.mockImplementationOnce(async () => {
        await Promise.resolve();
        report(child);
      });
    }
    await vi.advanceTimersByTimeAsync(20);
    await running;
    await engine.close();
    report(child);
    expect(attempt).not.toHaveBeenCalled();
    expect(onEvent).toHaveBeenCalledExactlyOnceWith({ type: "usage", usage: { complete: false, input: 10 } });
  },
);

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

it("charges a usage report that detects a child timeout before the timer fires", async () => {
  vi.useFakeTimers();
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  const { engine } = fixture(
    async (handle, name) => {
      if (name === "root") {
        await expect(handle.call("child", {})).rejects.toMatchObject({ code: codes.timeout });
        return { left: handle.limits.maxTokens };
      }
      handle.reserveModelRequest?.();
      clock.mockReturnValue(21);
      handle.emit({ type: "usage", usage: { complete: false, input: 10 } });
      return {};
    },
    { maxTokens: 10 },
    { timeoutMs: 20 },
  );
  try {
    await expect(engine.invoke("root", {})).resolves.toMatchObject({ output: { left: 0 } });
  } finally {
    clock.mockRestore();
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
