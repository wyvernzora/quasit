import { afterEach, expect, it, vi } from "vitest";

import { codes, type Execution, type Invocation, type JsonObject } from "@quasit/core";

import { fixture } from "../support/served/budget.js";

afterEach(() => {
  vi.useRealTimers();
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
