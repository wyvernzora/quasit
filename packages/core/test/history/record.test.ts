import { setImmediate } from "node:timers/promises";

import { expect, it, vi } from "vitest";

import {
  codes,
  createEngine,
  inMemoryCatalog,
  inMemoryRunStore,
  QuasitError,
  runReader,
  type TaskRevision,
  type TaskDriver,
  type HistoryOptions,
  type HostTool,
  type Invocation,
  type JsonObject,
  type RunEvent,
  type RunStore,
} from "@quasit/core";

import { failure } from "../support/served/failure.js";

const schema = { type: "object" };

function task(name: string, target: string): TaskRevision {
  return {
    revision: name + "-v1",
    manifest: {
      name,
      driver: "test",
      description: name,
      input: schema,
      output: schema,
      tools: [{ alias: "next", target }],
    },
    artifact: { version: 1, payload: { credentials: "private" } },
  };
}

type Handler = (name: string, handle: Invocation, data: JsonObject) => Promise<JsonObject>;
const forward: Handler = (_, { call }, input) => call("next", input);

function setup(
  history: HistoryOptions,
  handle: Handler = forward,
  execute: HostTool["execute"] = data => Promise.resolve(data),
  dispose: (name: string) => Promise<void> = () => Promise.resolve(),
) {
  const open = vi.fn<TaskDriver["open"]>((_, contract, invocation) =>
    Promise.resolve({ run: data => handle(contract.name, invocation, data), dispose: () => dispose(contract.name) }),
  );
  const write = vi.fn(execute);
  const engine = createEngine({
    tasks: inMemoryCatalog([task("root", "child"), task("child", "write")]),
    drivers: { test: { versions: [1], open, close: () => Promise.resolve() } },
    policy: () => true,
    tools: [{ contract: { name: "write", description: "", input: schema, output: schema }, execute: write }],
    history,
  });
  return { engine, open, write };
}

async function collect<T>(items: AsyncIterable<T>) {
  const values = [];
  for await (const item of items) {
    values.push(item);
  }
  return values;
}

it("records identical calls in dispatch order while preserving reverse completion and input/output snapshots", async () => {
  const store = inMemoryRunStore();
  const replies = [Promise.withResolvers<JsonObject>(), Promise.withResolvers<JsonObject>()] as const;
  const both = Promise.withResolvers<undefined>();
  const second = Promise.withResolvers<undefined>();
  let count = 0;
  const { engine, open, write } = setup(
    { store, canRead: () => true, capture: () => true },
    async (name, { call }, input) => {
      if (name === "root") {
        const [first, last] = await Promise.all([
          call("next", input),
          call("next", input).then(result => {
            second.resolve(undefined);
            return result;
          }),
        ]);
        const results = [first.value ?? null, last.value ?? null];
        last.value = "changed";
        return { results };
      }
      return call("next", input);
    },
    input => {
      input.value = "changed";
      if (++count === 2) {
        both.resolve(undefined);
      }
      return count === 1 ? replies[0].promise : replies[1].promise;
    },
  );
  const data = { value: "original" };
  const running = engine.invoke("root", data);
  data.value = "changed";
  await both.promise;
  const [summary] = await collect(engine.runs.list());
  if (!summary) {
    throw new Error("Missing live run");
  }
  const live = await engine.runs.read(summary.runId);
  expect(live?.status).toBe("running");
  const starts = live?.events.filter(event => event.type === "started") ?? [];
  expect(starts).toHaveLength(5);
  expect(new Set(starts.map(event => event.invocationId)).size).toBe(5);
  for (const event of starts) {
    expect(event.at).toBeGreaterThanOrEqual(summary.startedAt);
    expect(event.input).toEqual({ value: { value: "original" } });
  }
  const ids = starts.map(event => event.invocationId);
  expect(starts).toMatchObject([
    { name: "root", driver: "test", revision: "root-v1", position: 0 },
    { name: "child", revision: "child-v1", position: 0, parentId: ids[0] },
    { name: "child", revision: "child-v1", position: 1, parentId: ids[0] },
    { name: "write", driver: "host", position: 0, parentId: ids[1] },
    { name: "write", driver: "host", position: 0, parentId: ids[2] },
  ]);
  replies[1].resolve({ value: 2 });
  await second.promise;
  replies[0].resolve({ value: 1 });
  const { runId, output } = await running;
  expect(runId).toBe(summary.runId);
  expect(output.results).toEqual([1, 2]);
  output.results = null;
  await engine.close();
  const trace = await engine.runs.read(runId);
  expect(trace?.status).toBe("succeeded");
  const finishes = trace?.events.filter(event => event.type === "finished");
  expect(finishes?.map(event => event.invocationId)).toEqual([ids[4], ids[2], ids[3], ids[1], ids[0]]);
  expect(finishes?.map(event => event.output?.value)).toEqual([
    { value: 2 },
    { value: 2 },
    { value: 1 },
    { value: 1 },
    { results: [1, 2] },
  ]);
  expect(open).toHaveBeenCalledTimes(3);
  expect(write).toHaveBeenCalledTimes(2);
});

it("counts only local attempt deltas and records safe retry reasons before the validated result", async () => {
  const store = inMemoryRunStore();
  const { engine } = setup({ store, capture: () => true }, (name, invocation) => {
    const { call } = invocation;
    if (name === "root") {
      return call("next", {});
    }
    const counts = {
      input: 2,
      output: 3,
      cacheRead: 4,
      cacheWrite: 1,
      totalTokens: 10,
      reasoning: 2,
      secret: "private",
      complete: true,
    } as const;
    invocation.emit({ type: "usage", usage: counts });
    invocation.emit({ type: "progress", text: "private rejected submission" });
    invocation.emit({ type: "retry", reason: "validation" });
    invocation.emit({ type: "usage", usage: { complete: false, output: 1, totalTokens: 1, imageOutput: 0 } });
    invocation.emit({ type: "retry", reason: "private reason" });
    invocation.emit({ type: "usage", usage: counts });
    return Promise.resolve({ answer: true });
  });
  const { runId } = await engine.invoke(
    "root",
    {},
    {
      onEvent(event) {
        if (event.type === "usage") {
          event.usage.output = 999;
        }
      },
    },
  );
  const trace = await store.read(runId);
  expect(JSON.stringify(trace)).not.toContain("private");
  const events = trace?.events ?? [];
  const [child, root] = events.filter(event => event.type === "finished");
  expect(events.filter(event => event.type === "retry")).toMatchObject([
    { invocationId: child?.invocationId, reason: "validation" },
    { invocationId: child?.invocationId, reason: "other" },
  ]);
  expect(child?.usage).toEqual({
    complete: false,
    input: 4,
    output: 7,
    cacheRead: 8,
    cacheWrite: 2,
    totalTokens: 21,
    reasoning: 4,
    imageOutput: 0,
  });
  expect(root?.usage).toBeUndefined();
  expect(root?.output).toEqual({ value: { answer: true } });
  await engine.close();
});

it("keeps completed writes, failed siblings and safe codes when the parent throws", async () => {
  const store = inMemoryRunStore();
  const { engine, write } = setup({ store, canRead: () => true }, async (name, invocation) => {
    const { call } = invocation;
    if (name === "child") {
      return call("next", {});
    }
    await expect(call("next", {})).rejects.toMatchObject({ code: codes.tool });
    await call("next", {});
    invocation.emit({ type: "usage", usage: { complete: false, input: 0 } });
    throw new QuasitError(codes.provider, "private reason", { cause: "private cause" });
  });
  write.mockRejectedValueOnce(new Error("private write")).mockResolvedValueOnce({ result: "private receipt" });
  const error = await failure(engine.invoke("root", { data: "private input" }));
  expect(error.code).toBe(codes.provider);
  expect(error.message).not.toContain("private");
  expect(error).not.toHaveProperty("cause");
  const trace = await engine.runs.read(error.runId);
  expect(trace?.status).toBe("failed");
  expect(JSON.stringify(trace)).not.toContain("private");
  expect(trace?.events.filter(event => event.type === "finished")).toMatchObject([
    { status: "failed", error: "tool" },
    { status: "failed", error: "tool" },
    { status: "succeeded", output: { redacted: true } },
    { status: "succeeded", output: { redacted: true } },
    { status: "failed", error: "provider", usage: { complete: false, input: 0 } },
  ]);
  expect(write).toHaveBeenCalledTimes(2);
  await engine.close();
});

it("redacts before store calls and distinguishes absent, redacted and null fields in both directions", async () => {
  const store = inMemoryRunStore();
  const append = vi.spyOn(store, "append");
  const { engine } = setup({ store, capture: ({ path }) => path.at(-1) !== "key" });
  const data = { rows: [{ key: "private", present: null }, {}] };
  const { output, runId } = await engine.invoke("root", data);
  expect(output).toEqual(data);
  expect(JSON.stringify(append.mock.calls)).not.toContain("private");
  const payload = { value: { rows: [{ key: null, present: null }, {}] }, redactedPaths: [["rows", "0", "key"]] };
  const events = (await store.read(runId))?.events ?? [];
  for (const event of events) {
    if (event.type === "started") {
      expect(event.input).toEqual(payload);
    }
    if (event.type === "finished") {
      expect(event.output).toEqual(payload);
    }
  }
  expect(await engine.runs.read(runId)).toBeUndefined();
  expect(await collect(engine.runs.list())).toEqual([]);
  await engine.close();
});

it("fails closed on policy exceptions and filters discovery and lookup without re-executing", async () => {
  const store = inMemoryRunStore();
  const { engine, open, write } = setup({
    store,
    capture: () => {
      throw new Error("private");
    },
  });
  const first = await engine.invoke("root", { data: "private" });
  const second = await engine.invoke("root", {});
  expect(first.runId).not.toBe(second.runId);
  const read = vi.spyOn(store, "read");
  const reader = runReader(store, id => {
    if (id === first.runId) {
      return true;
    }
    throw new Error("private policy");
  });
  expect(await reader.read(second.runId)).toBeUndefined();
  expect(read).not.toHaveBeenCalled();
  expect(await collect(reader.list())).toMatchObject([{ runId: first.runId }]);
  const trace = await reader.read(first.runId);
  expect(trace?.events[0]).toMatchObject({ input: { redacted: true } });
  expect(JSON.stringify(trace)).not.toContain("private");
  read.mockRejectedValueOnce(new Error("private read"));
  await expect(reader.read(first.runId)).rejects.toThrow("History unavailable");
  expect(open).toHaveBeenCalledTimes(4);
  expect(write).toHaveBeenCalledTimes(2);
  await engine.close();
});

it("rejects failed admission without dispatch and sanitizes failures before resolution", async () => {
  const store = inMemoryRunStore();
  const { engine, open, write } = setup({ store });
  const missing = await failure(engine.invoke("private name", {}));
  expect(missing.code).toBe(codes.unavailable);
  const trace = await store.read(missing.runId);
  expect(trace?.events).toMatchObject([{ type: "ended", error: "unavailable", status: "failed" }]);
  expect(JSON.stringify(trace)).not.toContain("private");
  vi.spyOn(store, "create").mockImplementationOnce(() => {
    throw new Error("private store");
  });
  const error = await failure(engine.invoke("root", {}));
  expect(error.historyIncomplete).toBe(true);
  expect(error.message).not.toContain("private");
  expect(error.runId).not.toBe(missing.runId);
  expect(open).not.toHaveBeenCalled();
  const original = store.append.bind(store);
  store.append = (id, event) =>
    event.type === "started" && event.driver === "host"
      ? Promise.reject(new Error("private store"))
      : original(id, event);
  const blocked = await failure(engine.invoke("root", {}));
  expect(blocked).toMatchObject({ code: codes.unavailable, historyIncomplete: true });
  expect(write).not.toHaveBeenCalled();
  await engine.close();
  const closed = await failure(engine.invoke("root", {}));
  expect(closed.code).toBe(codes.closed);
  expect(closed.runId).toBeTruthy();
});

it.each(["finished", "ended"] as const)(
  "preserves a known result if %s persistence fails after an effect",
  async type => {
    const storage = inMemoryRunStore();
    const events: RunEvent[] = [];
    const store: RunStore = {
      ...storage,
      append(id, event) {
        events.push(event);
        if (event.type === type) {
          return Promise.reject(new Error("private storage"));
        }
        return storage.append(id, event);
      },
    };
    const { engine, write } = setup({ store });
    const result = await engine.invoke("root", { count: 1 });
    expect(result).toMatchObject({ historyIncomplete: true, output: { count: 1 } });
    expect(write).toHaveBeenCalledTimes(1);
    expect(events.at(-1)?.type).toBe(type);
    expect(events.filter(event => event.type === type)).toHaveLength(1);
    expect((await storage.read(result.runId))?.status).toBe("running");
    await engine.close();
  },
);

it("serializes appends and drains the terminal write on cancellation and shutdown", async () => {
  const storage = inMemoryRunStore();
  const controller = new AbortController();
  const ending = Promise.withResolvers<undefined>();
  const flush = Promise.withResolvers<undefined>();
  let active = 0;
  let peak = 0;
  const store: RunStore = {
    ...storage,
    async append(id, event) {
      peak = Math.max(peak, ++active);
      await setImmediate();
      if (event.type === "ended") {
        ending.resolve(undefined);
        await flush.promise;
      }
      await storage.append(id, event);
      active--;
    },
  };
  const { engine } = setup({ store }, (_, invocation) => {
    invocation.emit({ type: "retry", reason: "provider" });
    invocation.emit({ type: "retry", reason: "missing" });
    controller.abort();
    return Promise.resolve({ late: true });
  });
  const error = failure(engine.invoke("root", {}, { signal: controller.signal }));
  const closed = vi.fn();
  const drain = engine.close().then(closed);
  await ending.promise;
  expect(closed).not.toHaveBeenCalled();
  flush.resolve(undefined);
  const { code, runId } = await error;
  expect(code).toBe(codes.cancelled);
  await drain;
  expect(peak).toBe(1);
  const trace = await storage.read(runId);
  expect(trace?.status).toBe("cancelled");
  expect(trace?.events).toMatchObject([
    { type: "started" },
    { type: "retry", reason: "provider" },
    { type: "retry", reason: "missing" },
    { type: "finished", status: "cancelled", error: "cancelled" },
    { type: "ended", status: "cancelled" },
  ]);
  expect(JSON.stringify(trace)).not.toContain("late");
});

it("retains the execution failure and local usage when the terminal append fails", async () => {
  const store = inMemoryRunStore();
  const append = store.append.bind(store);
  store.append = (id, event) => {
    if (event.type === "ended") {
      throw new Error("private storage");
    }
    return append(id, event);
  };
  const { engine, write } = setup({ store }, async (name, invocation) => {
    const input = name === "root" ? 2 : 3;
    const usage = { complete: true, input, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: input } as const;
    invocation.emit({ type: "usage", usage });
    const result = await invocation.call("next", {});
    if (name === "root") {
      throw new QuasitError(codes.limit, "private driver");
    }
    return result;
  });
  const error = await failure(engine.invoke("root", {}));
  expect(error).toMatchObject({ code: codes.limit, historyIncomplete: true });
  expect(error.message).not.toContain("private");
  const trace = await store.read(error.runId);
  const finishes = trace?.events.filter(event => event.type === "finished");
  expect(finishes).toMatchObject([
    { status: "succeeded" },
    { status: "succeeded", usage: { input: 3, totalTokens: 3, complete: true } },
    { status: "failed", error: "limit", usage: { input: 2, totalTokens: 2, complete: true } },
  ]);
  expect(write).toHaveBeenCalledTimes(1);
  await engine.close();
});

it.each(["succeeded", "failed"] as const)(
  "keeps a %s child outcome when the parent is cancelled during child disposal",
  async status => {
    const store = inMemoryRunStore();
    const controller = new AbortController();
    const disposing = Promise.withResolvers<undefined>();
    const release = Promise.withResolvers<undefined>();
    const receipt = { receipt: "written" };
    let delivery: Promise<JsonObject> | undefined;
    const { engine, write } = setup(
      { store, capture: () => true },
      async (name, invocation) => {
        if (name === "root") {
          delivery = invocation.call("next", {});
          return delivery;
        }
        const result = await invocation.call("next", {});
        if (status === "failed") {
          throw new QuasitError(codes.provider, "private failure");
        }
        return result;
      },
      () => Promise.resolve(receipt),
      async name => {
        if (name !== "child") {
          return;
        }
        disposing.resolve(undefined);
        await release.promise;
      },
    );
    const running = failure(engine.invoke("root", {}, { signal: controller.signal }));
    await disposing.promise;
    controller.abort();
    const error = await running;
    expect(error).toMatchObject({ code: codes.cancelled, historyIncomplete: true });
    await expect(delivery).rejects.toMatchObject({ code: codes.cancelled });
    const closing = engine.close();
    expect((await store.read(error.runId))?.status).toBe("running");
    release.resolve(undefined);
    await closing;
    const trace = await store.read(error.runId);
    const finishes = trace?.events.filter(event => event.type === "finished");
    expect(finishes).toMatchObject([
      { status: "succeeded", output: { value: receipt } },
      status === "failed" ? { status, error: codes.provider } : { status, output: { value: receipt } },
      { status: "cancelled", error: codes.cancelled },
    ]);
    expect(write).toHaveBeenCalledTimes(1);
  },
);

it("returns no trace when the read grant is revoked during an asynchronous load", async () => {
  const store = inMemoryRunStore();
  const { engine } = setup({ store, capture: () => true });
  const { runId } = await engine.invoke("root", { data: "private" });
  const trace = await store.read(runId);
  const load = Promise.withResolvers<typeof trace>();
  const read = vi.spyOn(store, "read").mockReturnValueOnce(load.promise);
  let granted = true;
  const reader = runReader(store, () => granted);
  const pending = reader.read(runId);
  expect(read).toHaveBeenCalledWith(runId);
  granted = false;
  load.resolve(trace);
  expect(await pending).toBeUndefined();
  await engine.close();
});
