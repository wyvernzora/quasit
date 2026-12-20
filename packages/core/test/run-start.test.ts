import { setImmediate, setTimeout } from "node:timers/promises";

import { expect, it, vi } from "vitest";

import {
  codes,
  createEngine,
  inMemoryCatalog,
  inMemoryRunStore,
  QuasitError,
  RunError,
  type Engine,
  type HistoryOptions,
  type JsonObject,
  type RunStore,
  type TaskLimits,
  type TaskRevision,
} from "@quasit/core";

const schema = { type: "object" };
const job: TaskRevision = {
  revision: "v1",
  manifest: { name: "job", driver: "test", description: "Hold until released", input: schema, output: schema },
  artifact: { version: 1, payload: {} },
};

/** The driver enters its run, then waits for the test to settle `gate`. */
function setup(history?: HistoryOptions, limits?: Partial<TaskLimits>) {
  const entered = Promise.withResolvers<undefined>();
  const gate = Promise.withResolvers<JsonObject>();
  const run = () => {
    entered.resolve(undefined);
    return gate.promise;
  };
  const open = () => Promise.resolve({ run, dispose: () => Promise.resolve() });
  const engine = createEngine({
    tasks: inMemoryCatalog([job]),
    drivers: { test: { versions: [1], open, close: () => Promise.resolve() } },
    ...(history && { history }),
    ...(limits && { limits }),
  });
  return { engine, entered, gate };
}

/** Commit the header only after a macrotask, so a reader cannot see it by microtask luck. */
function slowStore(): RunStore {
  const store = inMemoryRunStore();
  const create = store.create.bind(store);
  store.create = async header => {
    await setImmediate();
    return create(header);
  };
  return store;
}

/** Fail unless `start` resolves while the driver is still held. */
async function startHeld(engine: Engine, entered: Promise<undefined>) {
  const held = entered.then(() => setTimeout(20, undefined));
  const handle = await Promise.race([engine.start("job", {}), held]);
  if (!handle) throw new Error("start waited for the held task");
  return handle;
}

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof RunError) return error;
    throw error;
  }
  throw new Error("Expected a failed run");
}

it("resolves at admission with a run ID that is readable as running and matches the result", async () => {
  const { engine, entered, gate } = setup({ store: slowStore(), canRead: () => true });
  const handle = await startHeld(engine, entered.promise);
  expect(await engine.runs.read(handle.runId)).toMatchObject({ runId: handle.runId, task: "job", status: "running" });
  await entered.promise;
  expect((await engine.runs.read(handle.runId))?.status).toBe("running");
  gate.resolve({ done: true });
  expect(await handle.result).toEqual({ runId: handle.runId, output: { done: true } });
  const trace = await engine.runs.read(handle.runId);
  expect(trace).toMatchObject({ runId: handle.runId, task: "job", status: "succeeded" });
  expect(trace?.events.at(-1)).toMatchObject({ type: "ended", status: "succeeded" });
  await engine.close();
});

it("rejects an unknown task like invoke and leaves an unresolved failed record", async () => {
  const { engine } = setup({ store: inMemoryRunStore(), canRead: () => true });
  const invoked = await rejection(engine.invoke("unknown", {}));
  const error = await rejection(engine.start("unknown", {}));
  expect(error).toMatchObject({ code: invoked.code, historyIncomplete: false });
  expect(error.code).toBe(codes.unavailable);
  expect(error.runId).not.toBe(invoked.runId);
  expect(await engine.runs.read(error.runId)).toMatchObject({ task: "<unresolved>", status: "failed" });
  await engine.close();
});

it("observes a dropped result that fails after admission", async () => {
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  try {
    const { engine, gate } = setup({ store: inMemoryRunStore() });
    await engine.start("job", {});
    gate.reject(new QuasitError(codes.provider, "private"));
    await engine.close();
    await setImmediate();
    expect(unhandled).not.toHaveBeenCalled();
  } finally {
    process.off("unhandledRejection", unhandled);
  }
});

it("still delivers the failure to a caller that awaits the result", async () => {
  const { engine, gate } = setup({ store: inMemoryRunStore() });
  const handle = await engine.start("job", {});
  gate.reject(new QuasitError(codes.provider, "private"));
  const error = await rejection(handle.result);
  expect(error).toMatchObject({ code: codes.provider, runId: handle.runId });
  await engine.close();
});

it("rejects start on a closed engine without creating a history entry", async () => {
  const store = inMemoryRunStore();
  const { engine } = setup({ store });
  await engine.close();
  const error = await rejection(engine.start("job", {}));
  expect(error).toMatchObject({ code: codes.closed, historyIncomplete: false });
  expect(await store.read(error.runId)).toBeUndefined();
  for await (const entry of store.list()) expect.fail("unexpected run " + entry.runId);
});

it("drains a started run on close", async () => {
  const { engine, entered, gate } = setup();
  const handle = await engine.start("job", {});
  await entered.promise;
  const closed = vi.fn();
  const closing = engine.close().then(closed);
  await setTimeout(20);
  expect(closed).not.toHaveBeenCalled();
  gate.resolve({ done: true });
  await closing;
  expect(await handle.result).toEqual({ runId: handle.runId, output: { done: true } });
});

it("cancels a started run when closing with cancel", async () => {
  const { engine, entered, gate } = setup();
  const handle = await engine.start("job", {});
  await entered.promise;
  const closing = engine.close({ cancel: true });
  gate.resolve({ late: true });
  const error = await rejection(handle.result);
  expect(error).toMatchObject({ code: codes.cancelled, runId: handle.runId });
  await closing;
});

it("rejects start when the run header cannot be written", async () => {
  const store = inMemoryRunStore();
  store.create = () => Promise.reject(new Error("private store"));
  const { engine, entered } = setup({ store });
  const error = await rejection(engine.start("job", {}));
  expect(error).toMatchObject({ code: codes.unavailable, historyIncomplete: true });
  await Promise.race([entered.promise.then(() => expect.fail("the task ran")), setImmediate()]);
  await engine.close();
});

it("resolves at admission without history", async () => {
  const { engine, entered, gate } = setup();
  const handle = await startHeld(engine, entered.promise);
  expect(await engine.runs.read(handle.runId)).toBeUndefined();
  gate.resolve({ done: true });
  expect(await handle.result).toEqual({ runId: handle.runId, output: { done: true } });
  await engine.close();
});

it("rejects start when the deadline passed while the header was written", async () => {
  const store = inMemoryRunStore();
  const create = store.create.bind(store);
  // Block the thread past the deadline, so no timer can fire before admission.
  store.create = header => {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    return create(header);
  };
  const { engine, entered } = setup({ store, canRead: () => true }, { timeoutMs: 10 });
  const started = await rejection(engine.start("job", {}));
  const invoked = await rejection(engine.invoke("job", {}));
  expect(started.code).toBe(codes.timeout);
  expect(invoked).toMatchObject({ code: started.code, historyIncomplete: started.historyIncomplete });
  await Promise.race([entered.promise.then(() => expect.fail("the task ran")), setImmediate()]);
  await engine.close();
  expect(await engine.runs.read(started.runId)).toMatchObject({ task: "job", status: "failed" });
});
