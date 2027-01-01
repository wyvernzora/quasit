import { expect, it, vi } from "vitest";

import {
  codes,
  createEngine,
  inMemoryCatalog,
  inMemoryRunStore,
  QuasitError,
  RunError,
  type InvokeOptions,
  type TaskDriver,
  type TaskRevision,
  type ToolPolicy,
} from "@quasit/core";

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
    artifact: { version: 1, payload: {} },
  };
}

/** `root` calls `child`, which calls the host tool `write`. Input `fail` makes `root` throw. */
function setup(policy: ToolPolicy = () => true) {
  const store = inMemoryRunStore();
  const create = vi.spyOn(store, "create");
  const append = vi.spyOn(store, "append");
  const entered = Promise.withResolvers<undefined>();
  const gate = Promise.withResolvers<undefined>();
  const open = vi.fn<TaskDriver["open"]>((_, contract, { call }) =>
    Promise.resolve({
      async run(input) {
        if (contract.name === "root" && input.hold === true) {
          entered.resolve(undefined);
          await gate.promise;
        }
        if (contract.name === "root" && input.fail === true) {
          throw new QuasitError(codes.provider, "private");
        }
        return call("next", {});
      },
      dispose: () => Promise.resolve(),
    }),
  );
  const engine = createEngine({
    tasks: inMemoryCatalog([task("root", "child"), task("child", "write")]),
    drivers: { test: { versions: [1], open, close: () => Promise.resolve() } },
    tools: [
      {
        contract: { name: "write", description: "", input: schema, output: schema },
        execute: () => Promise.resolve({ ok: true }),
      },
    ],
    policy,
    history: { store, canRead: () => true },
  });
  return { engine, store, create, append, entered, gate };
}

const off: InvokeOptions = { record: false };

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

it("returns a result without writing anything when recording is off", async () => {
  const { engine, create, append } = setup();
  const result = await engine.invoke("root", {}, off);
  expect(result).toEqual({ runId: result.runId, output: { ok: true } });
  expect(result.runId).toBeTruthy();
  expect(create).not.toHaveBeenCalled();
  expect(append).not.toHaveBeenCalled();
  expect(await engine.runs.read(result.runId)).toBeUndefined();
  await engine.close();
});

it("fails like a recorded run without writing a failure record", async () => {
  const { engine, create, append } = setup();
  const failed = await rejection(engine.invoke("root", { fail: true }, off));
  const missing = await rejection(engine.invoke("unknown", {}, off));
  expect(create).not.toHaveBeenCalled();
  expect(append).not.toHaveBeenCalled();
  expect(failed).toMatchObject({ code: codes.provider, historyIncomplete: false });
  expect(missing).toMatchObject({ code: codes.unavailable, historyIncomplete: false });
  expect(await engine.runs.read(missing.runId)).toBeUndefined();
  expect((await rejection(engine.invoke("root", { fail: true }))).code).toBe(failed.code);
  expect((await rejection(engine.invoke("unknown", {}))).code).toBe(missing.code);
  await engine.close();
});

it("applies the tool policy to an unrecorded run", async () => {
  const { engine, create } = setup((_, binding) => binding.target !== "write");
  const unrecorded = await rejection(engine.invoke("root", {}, off));
  expect(unrecorded).toMatchObject({ code: codes.tool, historyIncomplete: false });
  expect(create).not.toHaveBeenCalled();
  expect((await rejection(engine.invoke("root", {}))).code).toBe(codes.tool);
  await engine.close();
});

it("cancels an unrecorded run whose signal aborts while it is held", async () => {
  const { engine, create, append, entered, gate } = setup();
  const controller = new AbortController();
  const running = engine.invoke("root", { hold: true }, { record: false, signal: controller.signal });
  await entered.promise;
  controller.abort();
  expect(await rejection(running)).toMatchObject({ code: codes.cancelled, historyIncomplete: false });
  gate.resolve(undefined);
  await engine.close();
  expect(create).not.toHaveBeenCalled();
  expect(append).not.toHaveBeenCalled();
});
