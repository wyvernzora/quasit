import { afterEach, expect, it, vi } from "vitest";

import { codes, inMemoryRunStore, type Invocation, type JsonObject } from "@quasit/core";

import { fixture } from "../support/served/budget.js";
import { objects } from "../support/nested.js";
import { failure } from "../support/served/failure.js";

afterEach(() => {
  vi.useRealTimers();
});

it.each(["root", "child", "write"])("charges shared JSON at %s before field capture", async target => {
  const store = inMemoryRunStore();
  const capture = vi.fn(() => false);
  let shared: JsonObject = { value: 1 };
  for (let depth = 0; depth < 35; depth++) {
    shared = { left: shared, right: shared };
  }
  const { engine, open, write } = fixture(
    handle => handle.call(target, shared),
    { maxBytes: 64 },
    {},
    { store, capture },
  );
  const error = await failure(engine.invoke("root", target === "root" ? shared : {}));
  expect(error.code).toBe(codes.limit);
  await engine.close();
  expect(await store.read(error.runId)).toMatchObject({ task: "root", status: "failed" });
  expect(capture).not.toHaveBeenCalled();
  expect(open).toHaveBeenCalledTimes(target === "root" ? 0 : 1);
  expect(write).not.toHaveBeenCalled();
});

it("applies a tighter child byte ceiling before capture without blocking the next sibling", async () => {
  const store = inMemoryRunStore();
  const capture = vi.fn(() => true);
  const { engine, write } = fixture(
    async handle => {
      await expect(handle.call("child", { secret: "private" })).rejects.toMatchObject({ code: codes.limit });
      return handle.call("write", {});
    },
    {},
    { maxBytes: 2 },
    { store, capture },
  );
  const { runId } = await engine.invoke("root", {});
  expect(capture).not.toHaveBeenCalled();
  expect(write).toHaveBeenCalledOnce();
  expect(JSON.stringify(await store.read(runId))).not.toContain("private");
  await engine.close();
});

it.each(["started", "ended", "preflight"])(
  "cancellation releases the caller during a blocked %s write while close drains",
  async type => {
    const store = inMemoryRunStore();
    const append = store.append.bind(store);
    const entered = Promise.withResolvers<undefined>();
    const release = Promise.withResolvers<undefined>();
    store.append = async (id, event) => {
      if (event.type === (type === "preflight" ? "ended" : type)) {
        entered.resolve(undefined);
        await release.promise;
      }
      await append(id, event);
    };
    const { engine, open, close, write } = fixture(handle => handle.call("write", { receipt: 17 }), {}, {}, { store });
    const running = engine.invoke(type === "preflight" ? "unknown" : "root", {});
    await entered.promise;
    const closing = engine.close({ cancel: true });
    const outcome = type === "ended" ? await running : await failure(running);
    expect(outcome.historyIncomplete).toBe(true);
    if (type === "ended") {
      expect(outcome).toMatchObject({ output: { receipt: 17 } });
    } else {
      expect(outcome).toMatchObject({ code: type === "started" ? codes.cancelled : codes.unavailable });
    }
    expect(close).not.toHaveBeenCalled();
    release.resolve(undefined);
    await closing;
    const trace = await store.read(outcome.runId);
    expect(trace?.status).toBe(type === "started" ? "cancelled" : type === "ended" ? "succeeded" : "failed");
    expect(trace?.events.at(-1)?.type).toBe("ended");
    expect(open).toHaveBeenCalledTimes(type === "ended" ? 1 : 0);
    expect(write).toHaveBeenCalledTimes(type === "ended" ? 1 : 0);
  },
);

it("keeps quota-triggering and disposal reports on the emitting invocation", async () => {
  const store = inMemoryRunStore();
  let child: Invocation | undefined;
  const { engine, dispose } = fixture(
    (handle, name) => {
      if (name === "root") {
        return handle.call("child", {});
      }
      child = handle;
      handle.emit({ type: "usage", usage: { complete: false, input: 3 } });
      return Promise.resolve({});
    },
    { maxTokens: 2 },
    {},
    { store },
  );
  dispose.mockImplementationOnce(() => {
    child?.emit({ type: "usage", usage: { complete: false, output: 4 } });
    return Promise.resolve();
  });
  const error = await failure(engine.invoke("root", {}));
  expect(error.code).toBe(codes.limit);
  await engine.close();
  const finishes = (await store.read(error.runId))?.events.filter(event => event.type === "finished");
  expect(finishes).toMatchObject([
    { error: "limit", usage: { complete: false, input: 3, output: 4 } },
    { error: "limit" },
  ]);
  expect(finishes?.[1]?.usage).toBeUndefined();
});

it("waits for timed-out child cleanup and its last usage before finishing a recovered parent", async () => {
  vi.useFakeTimers();
  const store = inMemoryRunStore();
  const entered = Promise.withResolvers<Invocation>();
  const resumed = Promise.withResolvers<undefined>();
  const release = Promise.withResolvers<JsonObject>();
  const { engine, close, dispose } = fixture(
    async (handle, name) => {
      if (name === "child") {
        entered.resolve(handle);
        return release.promise;
      }
      await expect(handle.call("child", {})).rejects.toMatchObject({ code: codes.timeout });
      resumed.resolve(undefined);
      return { recovered: true };
    },
    { timeoutMs: 500 },
    { timeoutMs: 20 },
    { store, capture: () => true },
  );
  const running = engine.invoke("root", {});
  const child = await entered.promise;
  dispose.mockImplementationOnce(() => {
    child.emit({ type: "usage", usage: { complete: false, output: 6 } });
    return Promise.resolve();
  });
  await vi.advanceTimersByTimeAsync(20);
  await resumed.promise;
  const closing = engine.close({ cancel: true });
  const outcome = await running;
  expect(outcome).toMatchObject({ output: { recovered: true }, historyIncomplete: true });
  const live = await store.read(outcome.runId);
  expect(live?.events.map(event => event.type)).toEqual(["started", "started"]);
  expect(close).not.toHaveBeenCalled();
  release.resolve({ late: true });
  await closing;
  const trace = await store.read(outcome.runId);
  expect(trace?.events.slice(2)).toMatchObject([
    { type: "finished", error: "timeout", usage: { complete: false, output: 6 } },
    { type: "finished", status: "succeeded", output: { value: { recovered: true } } },
    { type: "ended", status: "succeeded" },
  ]);
  expect(JSON.stringify(trace)).not.toContain("late");
  expect(dispose).toHaveBeenCalledTimes(2);
});

it.each(["root", "child"])("isolates an early %s receipt from history while disposal is pending", async target => {
  vi.useFakeTimers();
  const store = inMemoryRunStore();
  const controller = new AbortController();
  const disposing = Promise.withResolvers<undefined>();
  const release = Promise.withResolvers<undefined>();
  const received = Promise.withResolvers<JsonObject>();
  const { engine, dispose } = fixture(
    async (handle, name) => {
      if (name === target) {
        return { receipt: { id: 17 } };
      }
      received.resolve(await handle.call("child", {}));
      return { done: true };
    },
    { timeoutMs: 500, maxBytes: 64 },
    { timeoutMs: 20 },
    { store, capture: () => true },
  );
  dispose.mockImplementationOnce(() => {
    disposing.resolve(undefined);
    return release.promise;
  });
  const running = engine.invoke("root", {}, { signal: controller.signal });
  await disposing.promise;
  if (target === "root") {
    controller.abort();
  } else {
    await vi.advanceTimersByTimeAsync(20);
  }
  const output = target === "root" ? (await running).output : await received.promise;
  expect(output).toEqual({ receipt: { id: 17 } });
  const receipt = output.receipt;
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) {
    throw new Error("Missing receipt");
  }
  receipt.id = 99;
  receipt.extra = "x".repeat(128);
  release.resolve(undefined);
  const { runId } = await running;
  await engine.close();
  const trace = await store.read(runId);
  const finish = trace?.events.find(event => event.type === "finished");
  expect(finish?.output).toEqual({ value: { receipt: { id: 17 } } });
});

it("charges a call's input when it is made, so one that cannot fit fails the run before it waits", async () => {
  const store = inMemoryRunStore();
  const capture = vi.fn(() => true);
  let payload: JsonObject = { value: 1 };
  for (let round = 0; round < 10; round++) {
    payload = { a: payload, b: payload };
  }
  const { engine } = fixture(
    async (handle, name) => {
      if (name === "child") {
        return new Promise(resolve => setTimeout(resolve, 20, {}));
      }
      void handle.call("child", {}).catch(() => undefined);
      // The root returns while this call would wait, but its input is charged at once.
      void handle.call("child", payload).catch(() => undefined);
      return {};
    },
    { maxConcurrency: 1, maxBytes: 32 },
    {},
    { store, capture },
  );
  const error = await failure(engine.invoke("root", {}));
  expect(error.code).toBe(codes.limit);
  await engine.close();
  const events = (await store.read(error.runId))?.events ?? [];
  expect(events.filter(event => event.type === "started" && event.queuedAt !== undefined)).toEqual([]);
  expect(capture).not.toHaveBeenCalled();
});

it("traces a child call refused for its input size alike, whether a slot is free or not", async () => {
  const traced = async (maxConcurrency: number) => {
    const store = inMemoryRunStore();
    const { engine } = fixture(
      async ({ call }) => {
        // With one slot, the write holds it when the refused call is made.
        const written = call("write", {});
        await expect(call("child", { secret: "private" })).rejects.toMatchObject({ code: codes.limit });
        await written;
        return {};
      },
      { maxConcurrency },
      { maxBytes: 2 },
      { store, capture: () => true },
    );
    const { runId } = await engine.invoke("root", {});
    await engine.close();
    const events = (await store.read(runId))?.events ?? [];
    const start = events.find(event => event.type === "started" && event.name === "child");
    // The refused call never waits, even behind the write.
    expect(start).not.toHaveProperty("queuedAt");
    const names = new Map(events.flatMap(e => (e.type === "started" ? [[e.invocationId, e.name]] : [])));
    // Ids name the invocation they stand for and times are left out, in an order no sibling's finish decides.
    const plain = (key: string, value: unknown) =>
      key === "at" || key === "queuedAt" ? undefined : key.endsWith("Id") ? names.get(value as string) : value;
    return { text: JSON.stringify(events), plain: events.map(event => JSON.stringify(event, plain)).sort() };
  };
  const queued = await traced(1);
  const free = await traced(2);
  expect(queued.plain.map(event => JSON.parse(event) as unknown)).toContainEqual(
    expect.objectContaining({ type: "finished", invocationId: "child", status: "failed", error: "limit" }),
  );
  expect(queued.plain.filter(event => event.includes('"invocationId":"child"'))).toHaveLength(2);
  expect(free.plain).toEqual(queued.plain);
  // The input the callee refused is never captured.
  expect(queued.text + free.text).not.toContain("private");
});

it("charges nothing for a tool's result that nests too deeply, and records the failure", async () => {
  const store = inMemoryRunStore();
  const { engine, write } = fixture(
    async ({ call }, name) => {
      if (name !== "root") {
        return { ran: name };
      }
      await expect(call("write", {})).rejects.toMatchObject({ code: codes.invalid });
      return call("child", {});
    },
    { maxBytes: 1000 },
    {},
    { store },
  );
  // Its text alone would take more than the budget.
  write.mockResolvedValue(objects(257));
  const { runId, output } = await engine.invoke("root", {});
  expect(output).toEqual({ ran: "child" });
  const events = (await store.read(runId))?.events ?? [];
  expect(events.filter(({ type }) => type === "finished")).toMatchObject([
    { status: "failed", error: codes.invalid },
    { status: "succeeded" },
    { status: "succeeded" },
  ]);
  await engine.close();
});
