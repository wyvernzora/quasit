import { afterEach, expect, it, vi } from "vitest";

import { codes, type Invocation } from "@quasit/core";

import { fixture } from "../support/served/budget.js";

afterEach(() => {
  vi.useRealTimers();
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

it("charges each reported token once, including partial usage, even when a driver catches the error", async () => {
  const onEvent = vi.fn();
  const { engine } = fixture(
    async (handle, name) => {
      if (name === "child") {
        handle.emit({
          type: "usage",
          usage: { complete: true, input: 1, output: 2, reasoning: 1, cacheRead: 1, cacheWrite: 1, totalTokens: 5 },
        });
      } else {
        await handle.call("child", {});
        handle.emit({ type: "usage", usage: { complete: false, input: 2, output: 2, reasoning: 2, cacheWrite1h: 1 } });
        expect(handle.limits.maxTokens).toBe(0);
        expect(() => {
          handle.emit({ type: "usage", usage: { complete: false, input: 1 } });
        }).toThrow();
      }
      return {};
    },
    { maxTokens: 10 },
  );
  await expect(engine.invoke("root", {}, { onEvent })).rejects.toMatchObject({ code: codes.limit });
  await engine.close();
  expect(onEvent).toHaveBeenCalledTimes(3);
});
