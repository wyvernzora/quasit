import { expect, it, vi } from "vitest";

import {
  codes,
  createEngine,
  type Execution,
  inMemoryCatalog,
  type Invocation,
  type JsonObject,
  type TaskDriver,
  type TaskRevision,
} from "@quasit/core";

const schema = { type: "object", properties: { count: { type: "integer" } }, required: ["count"] };

function task(revision = "v1"): TaskRevision {
  return {
    revision,
    manifest: { driver: "fake", name: "counter", description: "Read a count", input: schema, output: schema },
    artifact: { version: 1, payload: { revision } },
  };
}

function fake(run: Execution["run"] = input => Promise.resolve(input)) {
  const dispose = vi.fn(() => Promise.resolve());
  const open = vi.fn<TaskDriver["open"]>(() => Promise.resolve({ run, dispose }));
  const close = vi.fn(() => Promise.resolve());
  return { versions: [1], open, close, dispose };
}

it("runs the revision that the options ask for and refuses one that the catalog lacks", async () => {
  const driver = fake();
  const tasks = [task()];
  const engine = createEngine({ tasks: inMemoryCatalog(tasks), drivers: { fake: driver } });
  const input = { count: 1 };
  const first = engine.invoke("counter", input, { revision: "v1" });
  tasks[0] = task("v2");
  input.count = 2;
  expect((await first).output).toEqual({ count: 1 });
  expect((await engine.invoke("counter", input)).output).toEqual({ count: 2 });
  expect(driver.open.mock.calls.map(([artifact]) => artifact.payload.revision)).toEqual(["v1", "v2"]);
  driver.open.mockClear();
  await expect(engine.invoke("counter", input, { revision: "old" })).rejects.toMatchObject({ code: codes.unavailable });
  expect(driver.open).not.toHaveBeenCalled();
  await engine.close();
});

it("delivers progress to a failing observer once and none through a disposed handle", async () => {
  let handle: Invocation | undefined;
  const driver = fake();
  const onEvent = vi.fn(() => {
    throw new Error("observer failed");
  });
  driver.open.mockImplementation((_artifact, _contract, invocation) => {
    handle = invocation;
    invocation.emit({ type: "progress", text: '{"count":1}' });
    return Promise.resolve({ run: () => Promise.resolve({ count: "1" }), dispose: driver.dispose });
  });
  const engine = createEngine({ tasks: inMemoryCatalog([task()]), drivers: { fake: driver } });
  await expect(engine.invoke("counter", { count: 1 }, { onEvent })).rejects.toMatchObject({ code: codes.invalid });
  handle?.emit({ type: "progress", text: "late" });
  expect(handle?.signal.aborted).toBe(true);
  expect(onEvent).toHaveBeenCalledTimes(1);
  await engine.close();
});

it("drains an admitted run while another engine uses a replacement driver and the same borrowed client", async () => {
  const pending = Promise.withResolvers<JsonObject>();
  const borrowed = { read: () => Promise.resolve({ count: 42 }), close: vi.fn() };
  const one = fake(() => pending.promise);
  const two = fake(borrowed.read);
  const tasks = inMemoryCatalog([task()]);
  const cli = createEngine({ tasks, drivers: { fake: one, alias: one } });
  const app = createEngine({ tasks, drivers: { fake: two } });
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
