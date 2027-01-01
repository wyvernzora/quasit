import { expect, it, vi } from "vitest";

import { codes, createEngine, inMemoryCatalog, inMemoryRunStore, RunError, type TaskRevision } from "@quasit/core";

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
