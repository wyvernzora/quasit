import { expect, it, onTestFinished, vi } from "vitest";

import { codes, type JsonObject } from "@quasit/core";

import { fixture } from "./budget-fixture.js";

const tick = () => new Promise(resolve => setImmediate(resolve));
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const pending = <T>(work: Promise<T>) => Promise.race([work, sleep(50).then(() => "still pending")]);

/** Count entries and exits, so a test can see how many calls were in flight at once. */
function gauge() {
  const counts = { active: 0, peak: 0, done: 0 };
  const enter = async () => {
    counts.peak = Math.max(counts.peak, ++counts.active);
    await tick();
    counts.active--;
    counts.done++;
  };
  return { counts, enter };
}

it("runs fifty children from one Promise.all with at most the limit in flight", async () => {
  const { counts, enter } = gauge();
  const { engine } = fixture(async ({ call }, name) => {
    if (name === "root") await Promise.all(Array.from({ length: 50 }, () => call("child", {})));
    else await enter();
    return {};
  });
  await expect(engine.invoke("root", {})).resolves.toMatchObject({ output: {} });
  expect(counts).toEqual({ active: 0, peak: 8, done: 50 });
  await engine.close();
});

it("starts waiting calls first in, first out", async () => {
  const order: unknown[] = [];
  const { engine } = fixture(
    async ({ call }, name, input) => {
      if (name === "root") await Promise.all([0, 1, 2, 3, 4].map(n => call("child", { n })));
      else order.push(input.n);
      await tick();
      return {};
    },
    { maxConcurrency: 1 },
  );
  await engine.invoke("root", {});
  expect(order).toEqual([0, 1, 2, 3, 4]);
  await engine.close();
});

it("counts host tool calls against the same limit as task calls", async () => {
  const { counts, enter } = gauge();
  const { engine, write } = fixture(
    async ({ call }, name) => {
      if (name === "root") await Promise.all(["child", "write", "child", "write"].map(alias => call(alias, {})));
      else await enter();
      return {};
    },
    { maxConcurrency: 2 },
  );
  write.mockImplementation(async input => {
    await enter();
    return input;
  });
  await engine.invoke("root", {});
  expect(counts).toEqual({ active: 0, peak: 2, done: 4 });
  await engine.close();
});

it("starts a queued child's own timeout when it leaves the queue", async () => {
  // Only the test moves the clock, so a slow machine cannot eat into the child's own 100 ms.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { engine } = fixture(
    async ({ call }, name) => {
      if (name === "root") await Promise.all([0, 1, 2, 3, 4].map(n => call("child", { n })));
      else await sleep(30);
      return {};
    },
    { maxConcurrency: 1 },
    { timeoutMs: 100 },
  );
  // The last child waits 120 ms, longer than its own 100 ms, before it runs for 30 ms.
  const running = engine.invoke("root", {});
  await vi.advanceTimersByTimeAsync(150);
  await expect(running).resolves.toMatchObject({ output: {} });
  await engine.close();
});

it("fails a call still queued at the caller's deadline without running it", async () => {
  // Only the test moves the clock, so a slow machine cannot spend the second run's 100 ms before its children pair up.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const held = Promise.withResolvers<undefined>();
  const ran: unknown[] = [];
  let queued: Promise<unknown> = Promise.resolve();
  let pair = 0;
  const paired = Promise.withResolvers<undefined>();
  const { engine } = fixture(
    async ({ call }, name, input) => {
      if (name === "child") {
        ran.push(input.n);
        // These children ignore cancellation and hold their slots until the test lets them go.
        if (input.n === 0 || input.n === 1) await held.promise;
        if (input.pair && ++pair === 2) paired.resolve(undefined);
        if (input.pair) await paired.promise;
        return {};
      }
      if (input.again) return Promise.all([3, 4].map(n => call("child", { n, pair: true }))).then(() => ({}));
      void call("child", { n: 0 }).catch(() => undefined);
      void call("child", { n: 1 }).catch(() => undefined);
      queued = call("child", { n: 2 }).catch((error: unknown) => error);
      return queued.then(() => ({}));
    },
    { maxConcurrency: 2, timeoutMs: 100 },
  );
  const timedOut = expect(engine.invoke("root", {})).rejects.toMatchObject({ code: codes.timeout });
  await vi.advanceTimersByTimeAsync(100);
  await timedOut;
  const waiter = pending(queued);
  await vi.advanceTimersByTimeAsync(50);
  await expect(waiter).resolves.toMatchObject({ code: codes.timeout });
  held.resolve(undefined);
  await vi.advanceTimersByTimeAsync(10);
  expect(ran).toEqual([0, 1]);
  // Both children of the next run hold a slot at the same time.
  await expect(engine.invoke("root", { again: true })).resolves.toMatchObject({ output: {} });
  expect(ran).toEqual([0, 1, 3, 4]);
  await engine.close();
});

it("cancelling a run rejects every waiter and settles the run as cancelled", async () => {
  const held = Promise.withResolvers<undefined>();
  const entered = Promise.withResolvers<undefined>();
  const controller = new AbortController();
  const ran: unknown[] = [];
  let waiters: Promise<unknown>[] = [];
  const { engine } = fixture(
    async ({ call }, name, input) => {
      if (name === "child") {
        ran.push(input.n);
        entered.resolve(undefined);
        await held.promise;
        return {};
      }
      void call("child", { n: 0 }).catch(() => undefined);
      waiters = [1, 2].map(n => call("child", { n }).catch((error: unknown) => error));
      return Promise.all(waiters).then(() => ({}));
    },
    { maxConcurrency: 1 },
  );
  const { result, settled } = await engine.start("root", {}, { signal: controller.signal });
  await entered.promise;
  controller.abort();
  await expect(result).rejects.toMatchObject({ code: codes.cancelled });
  const cancelled = { code: codes.cancelled };
  await expect(pending(Promise.all(waiters))).resolves.toMatchObject([cancelled, cancelled]);
  held.resolve(undefined);
  await settled;
  expect(ran).toEqual([0]);
  await engine.close();
});

it.each([
  [{ maxConcurrency: 4 }, { maxConcurrency: 1 }, {}, 1, 4],
  [{ maxConcurrency: 4 }, {}, { maxConcurrency: 2 }, 4, 2],
  [{ maxConcurrency: 3 }, {}, { maxConcurrency: 100 }, 3, 3],
  [{ maxConcurrency: 4 }, { maxConcurrency: 1 }, { maxConcurrency: 2 }, 1, 2],
] as const)(
  "under ceiling %j with root %j and child %j, the root may run %i calls and the child %i",
  async (ceiling, root, child, rootLimit, childLimit) => {
    const { counts, enter } = gauge();
    const seen: number[] = [];
    const { engine, write } = fixture(
      async ({ call, limits }, name): Promise<JsonObject> => {
        seen.push(limits.maxConcurrency);
        if (name === "root") return call("child", {});
        await Promise.all(Array.from({ length: 6 }, () => call("write", {})));
        return {};
      },
      ceiling,
      child,
      undefined,
      root,
    );
    write.mockImplementation(async input => {
      await enter();
      return input;
    });
    await expect(engine.invoke("root", {})).resolves.toMatchObject({ output: {} });
    expect(seen).toEqual([rootLimit, childLimit]);
    expect(counts.peak).toBe(childLimit);
    await engine.close();
  },
);
