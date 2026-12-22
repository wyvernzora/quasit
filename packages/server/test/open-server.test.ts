import { expect, onTestFinished, test, vi } from "vitest";

import { codes, inMemoryTriggerStore, type TriggerStore } from "@quasit/core";
import { openServer } from "@quasit/server";

import { echo, fakeInference, inference, put, serve, serverWorkspace } from "./server-workspace.js";
import { triggerFiles, triggerServer } from "./trigger-workspace.js";

const connections = vi.hoisted(() => ({ closed: 0 }));

vi.mock("@quasit/connections", async original => {
  const actual = await original<typeof import("@quasit/connections")>();
  return {
    ...actual,
    loadConnections(...args: Parameters<typeof actual.loadConnections>) {
      const loaded = actual.loadConnections(...args);
      return {
        ...loaded,
        close() {
          connections.closed++;
          return loaded.close();
        },
      };
    },
  };
});

const hold = { "tasks/hold/task.yaml": inference("fake/hold"), "tasks/hold/task.md": "Wait.\n" };

test("one engine runs two runs at the same time and both finish", async () => {
  const workspace = await serverWorkspace(hold);
  const { server, fake } = await serve(workspace);
  expect(server.tasks).toBe(1);
  const first = await server.engine.start("hold", {});
  const second = await server.engine.start("hold", {});
  await fake.holding(2);
  fake.release();
  await expect(first.result).resolves.toMatchObject({ output: {} });
  await expect(second.result).resolves.toMatchObject({ output: {} });
});

test("close lets an admitted run finish within the grace and refuses new runs", async () => {
  const workspace = await serverWorkspace({ ...hold, "connections.yaml": "" });
  const { server, fake } = await serve(workspace);
  const run = await server.engine.start("hold", {});
  await fake.holding(1);
  connections.closed = 0;
  let closed = false;
  const closing = server.close({ graceMs: 60000 }).then(() => (closed = true));
  await expect(server.engine.invoke("hold", {})).rejects.toMatchObject({ code: codes.closed });
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(closed).toBe(false);
  expect(connections.closed).toBe(0);
  fake.release();
  await expect(run.result).resolves.toMatchObject({ output: {} });
  await closing;
  expect(connections.closed).toBe(1);
  expect(fake.closed).toBe(1);
});

test("a run that outlasts the grace is cancelled and the connections close once", async () => {
  const workspace = await serverWorkspace({ ...hold, "connections.yaml": "" });
  const { server, fake } = await serve(workspace);
  const run = await server.engine.start("hold", {});
  await fake.holding(1);
  connections.closed = 0;
  await server.close({ graceMs: 10 });
  await expect(run.result).rejects.toMatchObject({ code: codes.cancelled });
  await server.close({ graceMs: 10 });
  expect(connections.closed).toBe(1);
});

/** Fake only the timers the server sets from here on. */
function fakeTimers() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
}

test("the drain clears every grace timer, and a close after it returns the same promise and sets none", async () => {
  const workspace = await serverWorkspace(hold);
  const { server, fake } = await serve(workspace);
  const run = await server.engine.start("hold", {});
  await fake.holding(1);
  fakeTimers();
  const closing = server.close({ graceMs: 60000 });
  expect(server.close({ graceMs: 30000 })).toBe(closing);
  expect(vi.getTimerCount()).toBe(2);
  fake.release();
  await expect(run.result).resolves.toMatchObject({ output: {} });
  await closing;
  expect(vi.getTimerCount()).toBe(0);
  expect(server.close({ graceMs: 60000 })).toBe(closing);
  expect(vi.getTimerCount()).toBe(0);
});

test("an admitted run may use all of a grace longer than one second", async () => {
  const workspace = await serverWorkspace(hold);
  const { server, fake } = await serve(workspace);
  const run = await server.engine.start("hold", {});
  await fake.holding(1);
  fakeTimers();
  const closing = server.close({ graceMs: 5000 });
  await vi.advanceTimersByTimeAsync(4000);
  fake.release();
  await expect(run.result).resolves.toMatchObject({ output: {} });
  await closing;
});

test("close waits for trigger work when the engine fails to close, and still rejects with that failure", async () => {
  const blocked = Promise.withResolvers<undefined>();
  const written = Promise.withResolvers<undefined>();
  const states = inMemoryTriggerStore();
  const store: TriggerStore = {
    get: id => states.get(id),
    async set(id, state) {
      blocked.resolve(undefined);
      await written.promise;
      await states.set(id, state);
    },
  };
  const failure = new Error("Driver failed");
  const files = { ...triggerFiles({ flow: "[{ source: claim, every: 60 }]" }), "connections.yaml": "" };
  const t = await triggerServer(files, {
    store,
    closeDriver: () => Promise.reject(failure),
    handlers: { claim: () => ({ items: ["a"] }) },
  });
  await blocked.promise;
  connections.closed = 0;
  let settled = false;
  const closing = t.server.close({ graceMs: 0 });
  closing.then(
    () => (settled = true),
    () => (settled = true),
  );
  // The engine has failed to close by now, while the store write is still held.
  await t.server.engine.close().catch(() => undefined);
  await new Promise(resolve => setImmediate(resolve));
  expect(settled).toBe(false);
  expect(t.entries).toEqual([]);
  expect(connections.closed).toBe(0);
  written.resolve(undefined);
  await expect(closing).rejects.toBeInstanceOf(AggregateError);
  await expect(closing).rejects.toMatchObject({ errors: [failure] });
  expect(t.entries.map(entry => entry.msg)).toEqual(["run refused"]);
  expect(connections.closed).toBe(1);
});

test("an inference opener that rejects fails start-up and closes the connections", async () => {
  const workspace = await serverWorkspace({ ...echo, "connections.yaml": "" });
  connections.closed = 0;
  const failure = new Error("No inference");
  await expect(openServer({ workspace, memory: true, env: {}, inference: () => Promise.reject(failure) })).rejects.toBe(
    failure,
  );
  expect(connections.closed).toBe(1);
});

test("a connection that takes a reserved name fails start-up and closes the connections", async () => {
  const connection = "kv:\n  driver: http\n  baseUrl: http://127.0.0.1:9\n";
  const workspace = await serverWorkspace({ ...echo, "connections.yaml": connection });
  connections.closed = 0;
  await expect(
    openServer({ workspace, memory: true, env: {}, inference: () => Promise.resolve(fakeInference().driver) }),
  ).rejects.toMatchObject({ code: codes.invalid });
  expect(connections.closed).toBe(1);
});

test("a refused model fails only its run while a TypeScript task still runs", async () => {
  const workspace = await serverWorkspace({
    ...echo,
    "tasks/refused/task.yaml": inference("refused/model"),
    "tasks/refused/task.md": "Refuse.\n",
  });
  const { server } = await serve(workspace);
  await expect(server.engine.invoke("refused", {})).rejects.toMatchObject({ code: codes.unavailable });
  await expect(server.engine.invoke("echo", { ok: true })).resolves.toMatchObject({ output: { ok: true } });
});

test("a task added after start-up runs without a restart", async () => {
  const workspace = await serverWorkspace(echo);
  const { server } = await serve(workspace);
  await put(workspace, { "tasks/late/task.yaml": inference("fake/now"), "tasks/late/task.md": "Answer.\n" });
  await expect(server.engine.invoke("late", {})).resolves.toMatchObject({ output: {} });
});

test.each([
  [undefined, false],
  ["captureConversation: true\n", true],
])("quasit.yaml %j sets conversation capture to %s", async (config, captured) => {
  const files = { "tasks/chat/task.yaml": inference("fake/chat"), "tasks/chat/task.md": "Chat.\n" };
  const workspace = await serverWorkspace(config === undefined ? files : { ...files, "quasit.yaml": config });
  const fake = fakeInference();
  const { server } = await serve(workspace, fake);
  const { runId } = await server.engine.invoke("chat", {});
  expect(fake.captured).toEqual([captured]);
  const trace = await server.engine.runs.read(runId);
  expect(trace?.events.some(event => event.type === "message")).toBe(captured);
});
