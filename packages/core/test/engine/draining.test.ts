import { afterEach, expect, it, vi } from "vitest";

import { codes, type Execution } from "@quasit/core";

import { fixture } from "../support/served/budget.js";

afterEach(() => {
  vi.useRealTimers();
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
