import { expect, it, vi } from "vitest";

import {
  codes,
  createEngine,
  inMemoryCatalog,
  inMemoryRunStore,
  RunError,
  type InvokeOptions,
  type RunResult,
  type TaskRevision,
} from "@quasit/core";

const schema = { type: "object" };
const job: TaskRevision = {
  revision: "v1",
  manifest: { name: "job", driver: "test", description: "Echo", input: schema, output: schema },
  artifact: { version: 1, payload: {} },
};

function setup() {
  const store = inMemoryRunStore();
  const create = vi.spyOn(store, "create");
  const open = () => Promise.resolve({ run: () => Promise.resolve({ ok: true }), dispose: () => Promise.resolve() });
  const engine = createEngine({
    tasks: inMemoryCatalog([job]),
    drivers: { test: { versions: [1], open, close: () => Promise.resolve() } },
    history: { store, canRead: () => true },
  });
  return { engine, store, create };
}

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof RunError) {
      return error;
    }
    throw error;
  }
  throw new Error("Expected a failed run");
}

it.each(["record", "signal"] as const)("admits a run whose %s getter closes the engine", async key => {
  const { engine, store } = setup();
  const options = {
    get [key]() {
      void engine.close();
      return key === "record" ? true : undefined;
    },
  } as InvokeOptions;
  const result = await engine.invoke("job", {}, options);
  expect(result).toEqual({ runId: result.runId, output: { ok: true } });
  await engine.close();
  expect(await store.read(result.runId)).toMatchObject({ task: "job", status: "succeeded" });
});

it("rejects a throwing getter as an internal failure without throwing synchronously", async () => {
  const { engine, create } = setup();
  const options = {
    get record(): boolean {
      throw new Error("private");
    },
  };
  let started: Promise<unknown> | undefined;
  expect(() => (started = engine.start("job", {}, options))).not.toThrow();
  for (const running of [started, engine.invoke("job", {}, options)]) {
    const error = await rejection(running ?? Promise.resolve());
    expect(error).toMatchObject({ code: codes.internal, historyIncomplete: true });
    expect(error.message).not.toContain("private");
  }
  expect(create).not.toHaveBeenCalled();
  await engine.close();
});

it("reads each option once per call and none on a closed engine", async () => {
  const { engine } = setup();
  const reads = new Map<string, number>();
  const options = {};
  for (const key of ["revision", "record", "signal", "onUncertainEffect", "onEvent"]) {
    Object.defineProperty(options, key, {
      enumerable: true,
      get() {
        reads.set(key, (reads.get(key) ?? 0) + 1);
        return undefined;
      },
    });
  }
  await engine.invoke("job", {}, options);
  await (
    await engine.start("job", {}, options)
  ).result;
  expect(Object.fromEntries(reads)).toEqual({ revision: 2, record: 2, signal: 2, onUncertainEffect: 2, onEvent: 2 });
  await engine.close();
  expect((await rejection(engine.invoke("job", {}, options))).code).toBe(codes.closed);
  expect((await rejection(engine.start("job", {}, options))).code).toBe(codes.closed);
  expect([...reads.values()]).toEqual([2, 2, 2, 2, 2]);
});

it("treats null options like an empty object", async () => {
  const { engine, store } = setup();
  const result = await engine.invoke("job", {}, null as never);
  expect(result).toEqual({ runId: result.runId, output: { ok: true } });
  expect((await store.read(result.runId))?.status).toBe("succeeded");
  await engine.close();
});

it("stops admission before reading close options", async () => {
  const { engine } = setup();
  let reentrant: Promise<RunResult> | undefined;
  await engine.close({
    get cancel() {
      reentrant = engine.invoke("job", {});
      return false;
    },
  });
  expect((await rejection(reentrant ?? Promise.resolve())).code).toBe(codes.closed);
});

it("honours record false delivered through a getter", async () => {
  const { engine, store, create } = setup();
  const append = vi.spyOn(store, "append");
  const options = {
    get record() {
      return false;
    },
  };
  const result = await engine.invoke("job", {}, options);
  expect(result).toEqual({ runId: result.runId, output: { ok: true } });
  expect(create).not.toHaveBeenCalled();
  expect(append).not.toHaveBeenCalled();
  await engine.close();
});
