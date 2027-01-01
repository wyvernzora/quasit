import { expect, it, onTestFinished, vi } from "vitest";

import { codes, inMemoryRunStore, type JsonObject, QuasitError, type RunEvent } from "@quasit/core";

import { fixture } from "../support/served/budget.js";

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
    if (name === "root") {
      await Promise.all(Array.from({ length: 50 }, () => call("child", {})));
    } else {
      await enter();
    }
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
      if (name === "root") {
        await Promise.all([0, 1, 2, 3, 4].map(n => call("child", { n })));
      } else {
        order.push(input.n);
      }
      await tick();
      return {};
    },
    { maxConcurrency: 1 },
  );
  await engine.invoke("root", {});
  expect(order).toEqual([0, 1, 2, 3, 4]);
  await engine.close();
});

it("keeps a slot handed to a waiter occupied for the next call", async () => {
  const gates = [0, 1, 2, 3].map(() => Promise.withResolvers<undefined>());
  const entered = [0, 1, 2, 3].map(() => Promise.withResolvers<undefined>());
  const counts = { active: 0, peak: 0 };
  const { engine } = fixture(
    async ({ call }, name, input) => {
      if (name === "child") {
        const n = Number(input.n);
        counts.peak = Math.max(counts.peak, ++counts.active);
        entered[n]?.resolve(undefined);
        await gates[n]?.promise;
        counts.active--;
        return {};
      }
      const calls = [0, 1, 2].map(n => call("child", { n }));
      await entered[1]?.promise;
      gates[0]?.resolve(undefined);
      // The third call runs in the first call's slot. A fourth must wait behind both.
      await entered[2]?.promise;
      calls.push(call("child", { n: 3 }));
      await sleep(20);
      for (const gate of gates) {
        gate.resolve(undefined);
      }
      await Promise.all(calls);
      return {};
    },
    { maxConcurrency: 2 },
  );
  await expect(engine.invoke("root", {})).resolves.toMatchObject({ output: {} });
  expect(counts).toEqual({ active: 0, peak: 2 });
  await engine.close();
});

it("counts host tool calls against the same limit as task calls", async () => {
  const { counts, enter } = gauge();
  const { engine, write } = fixture(
    async ({ call }, name) => {
      if (name === "root") {
        await Promise.all(["child", "write", "child", "write"].map(alias => call(alias, {})));
      } else {
        await enter();
      }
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
      if (name === "root") {
        await Promise.all([0, 1, 2, 3, 4].map(n => call("child", { n })));
      } else {
        await sleep(30);
      }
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
        if (input.n === 0 || input.n === 1) {
          await held.promise;
        }
        if (input.pair && ++pair === 2) {
          paired.resolve(undefined);
        }
        if (input.pair) {
          await paired.promise;
        }
        return {};
      }
      if (input.again) {
        return Promise.all([3, 4].map(n => call("child", { n, pair: true }))).then(() => ({}));
      }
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
        if (name === "root") {
          return call("child", {});
        }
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

it("traces when a waiting call was made, and records a call that died in the queue", async () => {
  // Only the test moves the clock, so a slow machine cannot spend the first run's 200 ms before its second child runs.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const store = inMemoryRunStore();
  const held = Promise.withResolvers<undefined>();
  let ran = 0;
  const { engine } = fixture(
    async ({ call }, name, input) => {
      if (name === "child") {
        ran++;
        if (input.hold) {
          await held.promise;
        } else {
          await sleep(20);
        }
        return {};
      }
      // The first call holds the only slot. When it ignores the deadline, the second dies in the queue.
      const first = call("child", { hold: input.die === true });
      await Promise.allSettled([first, call("child", {})]);
      return {};
    },
    { maxConcurrency: 1, timeoutMs: 200 },
    {},
    { store },
  );
  const children = async (runId: string) => {
    const events = (await store.read(runId))?.events ?? [];
    const started = events.filter(
      (event): event is Extract<RunEvent, { type: "started" }> => event.type === "started" && event.name === "child",
    );
    const outcome = ({ invocationId }: { invocationId: string }) =>
      events.find(event => event.type === "finished" && event.invocationId === invocationId);
    return started.map(start => ({ start, finish: outcome(start) }));
  };

  const waited = await engine.start("root", {});
  await vi.advanceTimersByTimeAsync(40);
  await waited.settled;
  const [first, second] = await children(waited.runId);
  expect(first?.start).not.toHaveProperty("queuedAt");
  expect(second?.start.queuedAt).toBeLessThan(second?.start.at ?? 0);
  expect(second?.finish).toMatchObject({ status: "succeeded" });

  const died = await engine.start("root", { die: true });
  const timedOut = expect(died.result).rejects.toMatchObject({ code: codes.timeout });
  await vi.advanceTimersByTimeAsync(200);
  await timedOut;
  held.resolve(undefined);
  await died.settled;
  const [running, queued] = await children(died.runId);
  expect(running?.start).not.toHaveProperty("queuedAt");
  expect(queued?.start.queuedAt).toBeLessThanOrEqual(queued?.start.at ?? 0);
  expect(queued?.finish).toMatchObject({ status: "failed", error: codes.timeout });
  expect(ran).toBe(3);
  await engine.close();
});

it("rejects a cancelled waiter at once while its record is still being written", async () => {
  const store = inMemoryRunStore();
  const append = store.append.bind(store);
  const blocked = Promise.withResolvers<undefined>();
  const unblock = Promise.withResolvers<undefined>();
  store.append = async (id, event) => {
    if (event.type === "started" && event.queuedAt !== undefined) {
      blocked.resolve(undefined);
      await unblock.promise;
    }
    await append(id, event);
  };
  const held = Promise.withResolvers<undefined>();
  const entered = Promise.withResolvers<undefined>();
  const controller = new AbortController();
  let waiter: Promise<unknown> = Promise.resolve();
  const { engine } = fixture(
    async ({ call }, name) => {
      if (name === "child") {
        entered.resolve(undefined);
        await held.promise;
        return {};
      }
      void call("child", {}).catch(() => undefined);
      waiter = call("child", {}).catch((error: unknown) => error);
      await waiter;
      return {};
    },
    { maxConcurrency: 1 },
    {},
    { store },
  );
  const { runId, settled } = await engine.start("root", {}, { signal: controller.signal });
  await entered.promise;
  controller.abort();
  await blocked.promise;
  await expect(pending(waiter)).resolves.toMatchObject({ code: codes.cancelled });
  // The caller could finish now, but must wait for the record.
  held.resolve(undefined);
  await sleep(20);
  unblock.resolve(undefined);
  await settled;
  const events = (await store.read(runId))?.events ?? [];
  const starts = events.filter((event): event is Extract<RunEvent, { type: "started" }> => event.type === "started");
  const queued = starts.find(event => event.queuedAt !== undefined);
  const root = starts.find(event => event.name === "root");
  const finished = (id?: string) => events.findIndex(event => event.type === "finished" && event.invocationId === id);
  expect(finished(queued?.invocationId)).toBeGreaterThan(0);
  // History holds the waiter's outcome before the caller's own finish.
  expect(finished(queued?.invocationId)).toBeLessThan(finished(root?.invocationId));
  await engine.close();
});

it("traces a call granted its slot just as its caller's deadline passes", async () => {
  // Only the test moves the clock, so a slow machine cannot spend the caller's 50 ms before the first child runs.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  onTestFinished(() => {
    clock.mockRestore();
    vi.useRealTimers();
  });
  const store = inMemoryRunStore();
  let ran = 0;
  const { engine, dispose } = fixture(
    async ({ call }, name) => {
      if (name === "child") {
        ran++;
        return {};
      }
      await Promise.allSettled([call("child", {}), call("child", {})]);
      return {};
    },
    { maxConcurrency: 1, timeoutMs: 50 },
    {},
    { store, capture: () => true },
  );
  // The first child's cleanup moves the clock past the caller's deadline without letting a timer fire, so the
  // second call receives its slot only to find its caller already out of time.
  dispose.mockImplementationOnce(() => {
    clock.mockReturnValue(80);
    vi.setSystemTime(Date.now() + 80);
    return Promise.resolve();
  });
  const { runId, result, settled } = await engine.start("root", {});
  await expect(result).rejects.toMatchObject({ code: codes.timeout });
  await settled;
  expect(ran).toBe(1);
  const events = (await store.read(runId))?.events ?? [];
  const starts = events.filter(
    (event): event is Extract<RunEvent, { type: "started" }> => event.type === "started" && event.name === "child",
  );
  expect(starts).toHaveLength(2);
  expect(starts[1]?.queuedAt).toBeLessThan(starts[1]?.at ?? 0);
  expect(starts[1]).toMatchObject({ input: { value: {} } });
  const finishes = events.filter(event => event.type === "finished" && event.invocationId === starts[1]?.invocationId);
  expect(finishes).toMatchObject([{ status: "failed", error: codes.timeout }]);
  await engine.close();
});

it.each([
  ["fail the run with limit while they wait", 5000],
  ["fit the budget and the run succeeds", 20000],
])("arguments that siblings queue behind a slow tool %s", async (_, maxBytes) => {
  const gate = Promise.withResolvers<undefined>();
  const text = "x".repeat(1000);
  const { engine, write } = fixture(
    async ({ call }, name) => {
      if (name === "root") {
        await Promise.all([call("child", {}), call("child", {})]);
      } else {
        await Promise.all([call("write", { text }), call("write", { text }), call("write", { text })]);
      }
      return {};
    },
    { maxConcurrency: 2, maxBytes },
    { maxConcurrency: 1 },
  );
  write.mockImplementation(async input => {
    await gate.promise;
    return input;
  });
  const result = engine.invoke("root", {});
  if (maxBytes === 5000) {
    // Two calls run and four wait. The waiting arguments alone exceed what the running ones leave.
    const waited = Promise.race([result, sleep(2000).then(() => "still waiting")]);
    await expect(waited).rejects.toMatchObject({ code: codes.limit });
    expect(write).toHaveBeenCalledTimes(2);
    gate.resolve(undefined);
  } else {
    gate.resolve(undefined);
    await expect(result).resolves.toMatchObject({ output: {} });
    expect(write).toHaveBeenCalledTimes(6);
  }
  await engine.close();
});

it("traces a queued call that runs and then fails exactly once", async () => {
  const store = inMemoryRunStore();
  const { engine, write } = fixture(
    async ({ call }) => {
      await Promise.allSettled([call("write", {}), call("write", { fail: true })]);
      return {};
    },
    { maxConcurrency: 1 },
    {},
    { store, capture: () => true },
  );
  write.mockImplementation(async input => {
    await tick();
    if (input.fail) {
      throw new Error("Write failed");
    }
    return input;
  });
  const { runId } = await engine.invoke("root", {});
  const events = (await store.read(runId))?.events ?? [];
  const starts = events.filter(
    (event): event is Extract<RunEvent, { type: "started" }> =>
      event.type === "started" && event.name === "storage/write",
  );
  expect(starts).toHaveLength(2);
  expect(starts[1]).toMatchObject({ input: { value: { fail: true } } });
  const finishes = events.filter(event => event.type === "finished" && event.invocationId === starts[1]?.invocationId);
  expect(finishes).toMatchObject([{ status: "failed" }]);
  await engine.close();
});

it("traces when a waiting host tool call was made", async () => {
  const store = inMemoryRunStore();
  const { engine, write } = fixture(
    async ({ call }) => {
      await Promise.all([call("write", {}), call("write", {})]);
      return {};
    },
    { maxConcurrency: 1 },
    {},
    { store },
  );
  write.mockImplementation(async input => {
    await sleep(5);
    return input;
  });
  const { runId } = await engine.invoke("root", {});
  const events = (await store.read(runId))?.events ?? [];
  const starts = events.filter(
    (event): event is Extract<RunEvent, { type: "started" }> =>
      event.type === "started" && event.name === "storage/write",
  );
  expect(starts[0]).not.toHaveProperty("queuedAt");
  expect(starts[1]).toHaveProperty("queuedAt");
  expect(starts[1]?.queuedAt).toBeLessThan(starts[1]?.at ?? 0);
  const finish = events.find(event => event.type === "finished" && event.invocationId === starts[1]?.invocationId);
  expect(finish).toMatchObject({ status: "succeeded" });
  await engine.close();
});

it("traces a waiter whose caller throws its own failure as cancelled", async () => {
  const store = inMemoryRunStore();
  const entered = Promise.withResolvers<undefined>();
  let ran = 0;
  const { engine } = fixture(
    async ({ call }, name) => {
      if (name === "child") {
        ran++;
        entered.resolve(undefined);
        await sleep(20);
        return {};
      }
      void call("child", {}).catch(() => undefined);
      void call("child", {}).catch(() => undefined);
      await entered.promise;
      throw new QuasitError(codes.invalid, "Caller failed");
    },
    { maxConcurrency: 1 },
    {},
    { store },
  );
  const { runId, result, settled } = await engine.start("root", {});
  await expect(result).rejects.toMatchObject({ code: codes.invalid });
  await settled;
  expect(ran).toBe(1);
  const events = (await store.read(runId))?.events ?? [];
  const queued = events
    .filter((event): event is Extract<RunEvent, { type: "started" }> => event.type === "started")
    .find(event => event.queuedAt !== undefined);
  expect(queued).toMatchObject({ name: "child" });
  const finish = events.find(event => event.type === "finished" && event.invocationId === queued?.invocationId);
  expect(finish).toMatchObject({ status: "cancelled", error: codes.cancelled });
  await engine.close();
});

it("a child of a saturated parent makes its own calls up to its own limit", async () => {
  const entered = Promise.withResolvers<undefined>();
  let active = 0;
  const { engine, write } = fixture(
    async ({ call, limits }, name) => {
      if (name === "root") {
        return Promise.all([call("child", {}), call("child", {})]).then(() => ({}));
      }
      expect(limits.maxConcurrency).toBe(2);
      await Promise.all([call("write", {}), call("write", {})]);
      return {};
    },
    { maxConcurrency: 2, timeoutMs: 1000 },
  );
  // Each write holds until both children have both of theirs in flight.
  write.mockImplementation(async input => {
    if (++active === 4) {
      entered.resolve(undefined);
    }
    await entered.promise;
    return input;
  });
  await expect(engine.invoke("root", {})).resolves.toMatchObject({ output: {} });
  expect(write).toHaveBeenCalledTimes(4);
  await engine.close();
});
