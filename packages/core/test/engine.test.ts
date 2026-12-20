import { expect, it, vi } from "vitest";

import {
  codes,
  createEngine,
  inMemoryCatalog,
  QuasitError,
  type TaskRuntime,
  type TaskRevision,
  type Execution,
  type Invocation,
  type JsonObject,
} from "@quasit/core";

const schema = {
  type: "object",
  properties: { count: { type: "integer" } },
  required: ["count"],
  additionalProperties: false,
};
function task(revision = "v1"): TaskRevision {
  return {
    revision,
    manifest: { runtime: "fake", name: "counter", description: "Read a count", input: schema, output: schema },
    artifact: { version: 1, payload: { revision } },
  };
}

function fake(run: Execution["run"] = input => Promise.resolve(input)) {
  const dispose = vi.fn(() => Promise.resolve());
  const open = vi.fn<TaskRuntime["open"]>(() => Promise.resolve({ run, dispose }));
  const close = vi.fn(() => Promise.resolve());
  return { versions: [1], open, close, dispose };
}

function host(runtime: TaskRuntime, revisions = [task()]) {
  return createEngine({ tasks: inMemoryCatalog(revisions), runtimes: { fake: runtime } });
}

it("pins the requested task and input before yielding to the host", async () => {
  const runtime = fake();
  const tasks = [task()];
  const engine = host(runtime, tasks);
  const input = { count: 1 };
  const first = engine.invoke("counter", input, { revision: "v1" });
  tasks[0] = task("v2");
  input.count = 2;
  expect((await first).output).toEqual({ count: 1 });
  expect((await engine.invoke("counter", input)).output).toEqual({ count: 2 });
  expect(runtime.open.mock.calls.map(([artifact]) => artifact.payload.revision)).toEqual(["v1", "v2"]);
  await engine.close();
});

it("rejects missing revisions, invalid contracts, inputs and incompatible artifacts before opening", async () => {
  const runtime = fake();
  const tasks = [task()];
  const engine = host(runtime, tasks);
  const valid = { count: 1 };
  await expect(engine.invoke("unknown", valid)).rejects.toMatchObject({ code: codes.unavailable });
  await expect(engine.invoke("counter", valid, { revision: "old" })).rejects.toMatchObject({ code: codes.unavailable });
  for (const input of [{ count: "1" }, {}, { count: 2, extra: true }, { count: Infinity }]) {
    await expect(engine.invoke("counter", input)).rejects.toMatchObject({ code: codes.invalid });
  }
  tasks[0] = { ...task(), artifact: { version: 2, payload: {} } };
  await expect(engine.invoke("counter", valid)).rejects.toMatchObject({ code: codes.unavailable });
  tasks[0] = { ...task(), manifest: { ...task().manifest, runtime: "constructor" } };
  await expect(engine.invoke("counter", valid)).rejects.toMatchObject({ code: codes.unavailable });
  tasks[0] = { ...task(), manifest: { ...task().manifest, output: { type: "string" } } };
  await expect(engine.invoke("counter", valid)).rejects.toMatchObject({ code: codes.invalid });
  expect(runtime.open).not.toHaveBeenCalled();
  await engine.close();
});

it("isolates diagnostics and preserves a validated result when disposal fails", async () => {
  const value = { count: 3 };
  const runtime = fake(() => Promise.resolve(value));
  const cleanup = new Error("disposal failed");
  runtime.dispose.mockImplementation(() => {
    value.count = 4;
    throw cleanup;
  });
  const onCleanupError = vi.fn(() => Promise.reject(new Error("observer failed")));
  const engine = createEngine({ tasks: inMemoryCatalog([task()]), runtimes: { fake: runtime }, onCleanupError });
  expect((await engine.invoke("counter", { count: 1 })).output).toEqual({ count: 3 });
  expect(runtime.dispose).toHaveBeenCalledTimes(1);
  expect(onCleanupError).toHaveBeenCalledWith(cleanup);
  await engine.close();
});

it("never substitutes progress for an invalid result or emits through a disposed handle", async () => {
  let handle: Invocation | undefined;
  const runtime = fake();
  const onEvent = vi.fn(() => {
    throw new Error("observer failed");
  });
  runtime.open.mockImplementation((_artifact, _contract, invocation) => {
    handle = invocation;
    invocation.emit({ type: "progress", text: '{"count":1}' });
    return Promise.resolve({ run: () => Promise.resolve({ count: "1" }), dispose: runtime.dispose });
  });
  const engine = host(runtime);
  await expect(engine.invoke("counter", { count: 1 }, { onEvent })).rejects.toMatchObject({ code: codes.invalid });
  handle?.emit({ type: "progress", text: "late" });
  expect(handle?.signal.aborted).toBe(true);
  expect(onEvent).toHaveBeenCalledTimes(1);
  expect(runtime.dispose).toHaveBeenCalledTimes(1);
  await engine.close();
});

it("keeps typed open and execution failures and disposes only successfully opened executions", async () => {
  const failure = new QuasitError(codes.busy, "capacity");
  const runtime = fake(() => Promise.reject(failure));
  runtime.open.mockRejectedValueOnce(new Error("plugin failed"));
  runtime.dispose.mockRejectedValueOnce(new Error("cleanup failed"));
  const engine = host(runtime);
  await expect(engine.invoke("counter", { count: 1 })).rejects.toMatchObject({ code: codes.internal });
  expect(runtime.dispose).not.toHaveBeenCalled();
  await expect(engine.invoke("counter", { count: 1 })).rejects.toMatchObject({
    code: failure.code,
  });
  expect(runtime.dispose).toHaveBeenCalledTimes(1);
  await engine.close();
});

it("drains an admitted run while another engine uses a replacement runtime and the same borrowed client", async () => {
  const pending = Promise.withResolvers<JsonObject>();
  const borrowed = { read: () => Promise.resolve({ count: 42 }), close: vi.fn() };
  const one = fake(() => pending.promise);
  const two = fake(borrowed.read);
  const tasks = inMemoryCatalog([task()]);
  const cli = createEngine({ tasks, runtimes: { fake: one, alias: one } });
  const app = createEngine({ tasks, runtimes: { fake: two } });
  const running = cli.invoke("counter", { count: 0 });
  const closed = cli.close();
  expect(cli.close()).toBe(closed);
  await expect(cli.invoke("counter", { count: 1 })).rejects.toMatchObject({ code: codes.closed });
  expect(one.close).not.toHaveBeenCalled();
  expect((await app.invoke("counter", { count: 2 })).output).toEqual({ count: 42 });
  pending.resolve({ count: 3 });
  expect((await running).output).toEqual({ count: 3 });
  await closed;
  expect(one.close).toHaveBeenCalledTimes(1);
  expect(two.close).not.toHaveBeenCalled();
  expect((await app.invoke("counter", { count: 4 })).output).toEqual({ count: 42 });
  await app.close();
  expect(borrowed.close).not.toHaveBeenCalled();
});

it("disposes a late open after cancellation without entering the task", async () => {
  const runtime = fake();
  const controller = new AbortController();
  const run = vi.fn((input: JsonObject) => Promise.resolve(input));
  runtime.open.mockImplementation(() => {
    controller.abort();
    return Promise.resolve({ run, dispose: runtime.dispose });
  });
  const engine = host(runtime);
  const running = engine.invoke("counter", { count: 1 }, { signal: controller.signal });
  await expect(running).rejects.toMatchObject({ code: codes.cancelled });
  expect(run).not.toHaveBeenCalled();
  expect(runtime.dispose).toHaveBeenCalledTimes(1);
  await engine.close();
});

it("rejects non-JSON payloads even inside fields that a schema leaves unconstrained", async () => {
  const runtime = fake();
  const simple = task();
  const engine = host(runtime, [{ ...simple, manifest: { ...simple.manifest, input: { type: "object" } } }]);
  const cyclic: JsonObject = {};
  cyclic.self = cyclic;
  for (const input of [cyclic, { nested: [Number.NaN] }]) {
    await expect(engine.invoke("counter", input)).rejects.toMatchObject({ code: codes.invalid });
  }
  expect(runtime.open).not.toHaveBeenCalled();
  await engine.close();
});

it("rejects named array properties on either side of the runtime boundary", async () => {
  const simple = task();
  const loose = { type: "object" };
  const items = Object.assign([1], { extra: new Date() });
  const runtime = fake(() => Promise.resolve({ items }));
  const engine = host(runtime, [{ ...simple, manifest: { ...simple.manifest, input: loose, output: loose } }]);
  const cyclic = [1];
  Object.assign(cyclic, { hidden: cyclic });
  await expect(engine.invoke("counter", { items: cyclic })).rejects.toMatchObject({ code: codes.invalid });
  expect(runtime.open).not.toHaveBeenCalled();
  await expect(engine.invoke("counter", { items: [1] })).rejects.toMatchObject({ code: codes.invalid });
  expect(runtime.dispose).toHaveBeenCalledTimes(1);
  await engine.close();
});

it("accepts shared JSON subtrees without treating repeated references as cycles", async () => {
  const simple = task();
  const engine = createEngine({
    runtimes: { fake: fake(() => Promise.resolve({ count: 1 })) },
    tasks: inMemoryCatalog([{ ...simple, manifest: { ...simple.manifest, input: { type: "object" } } }]),
    limits: { maxBytes: 32 * 1024 * 1024 },
  });
  let shared: JsonObject = { count: 1 };
  for (let i = 0; i < 20; i++) shared = { a: shared, b: shared };
  expect((await engine.invoke("counter", shared)).output).toEqual({ count: 1 });
  await engine.close();
});
