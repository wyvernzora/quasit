import { addAbortListener, getEventListeners } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

import { expect, onTestFinished, test, vi } from "vitest";
import { type Context, fauxAssistantMessage } from "@earendil-works/pi-ai";

import {
  codes,
  createEngine,
  createRunInspector,
  inMemoryCatalog,
  inMemoryRunStore,
  type TaskDriver,
} from "@quasit/core";

import { createHost } from "../../src/driver/host.js";
import type { Backend, Conversation, SessionRuntime } from "../../src/driver/runtime.js";
import { config, setup, tool } from "../support/fixture.js";
import { answer, classifier, engineFor, query, read, reader, submit, withLookup } from "../support/engine.js";

const child = { ...classifier, manifest: { ...classifier.manifest, ...reader, output: classifier.manifest.output } };
const timed = (name: string, timeoutMs: number) => ({
  ...classifier,
  manifest: { ...classifier.manifest, name, limits: { timeoutMs } },
});
const pending = <T>(work: Promise<T>, ms = 300) => Promise.race([work, delay(ms).then(() => "still pending")]);
/** Settle a request's outcome, or report that it is still waiting once pending callbacks have run. */
const settledNow = (work: Promise<unknown>) =>
  Promise.race([
    work.then(
      () => "resolved",
      (error: unknown) => error,
    ),
    new Promise(resolve => setImmediate(resolve, "still pending")),
  ]);
const message = (context: Context) => /m\d/.exec(JSON.stringify(context.messages))?.[0];

function recorded(runtime: SessionRuntime) {
  const store = inMemoryRunStore();
  const engine = createEngine({
    tasks: inMemoryCatalog([classifier]),
    drivers: { inference: runtime },
    history: { store, canRead: () => true },
    policy: () => true,
  });
  onTestFinished(() => engine.close());
  return { engine, inspector: createRunInspector(engine.runs) };
}

test("five tasks share a pool of two and never hold more than two sessions", async () => {
  const { provider, runtime } = await setup({ maxSessions: 2 });
  const engine = engineFor(runtime);
  let peak = 0;
  const respond = async () => {
    peak = Math.max(peak, runtime.stats().active);
    await delay(20);
    return submit();
  };
  provider.setResponses(Array.from({ length: 5 }, () => respond));
  const runs = await Promise.all(Array.from({ length: 5 }, () => engine.invoke("classify", query)));
  expect(runs.map(run => run.output)).toEqual(Array.from({ length: 5 }, () => answer));
  expect(peak).toBe(2);
  await vi.waitFor(() => {
    expect(runtime.stats()).toMatchObject({ active: 0, waiting: 0, opened: 5, closed: 5 });
  });
});

test("runs waiting for a session are served first in, first out", async () => {
  const { provider, runtime } = await setup({ maxSessions: 1 });
  const engine = engineFor(runtime);
  const held = Promise.withResolvers<undefined>();
  const entered = Promise.withResolvers<undefined>();
  const order: unknown[] = [];
  const next = (context: Context) => {
    order.push(message(context));
    return submit();
  };
  provider.setResponses([
    async () => {
      entered.resolve(undefined);
      await held.promise;
      return submit();
    },
    next,
    next,
    next,
  ]);
  const runs = [engine.invoke("classify", { message: "m0" })];
  await entered.promise;
  for (const n of [1, 2, 3]) {
    runs.push(engine.invoke("classify", { message: "m" + String(n) }));
    await vi.waitFor(() => {
      expect(runtime.stats().waiting).toBe(n);
    });
  }
  held.resolve(undefined);
  await Promise.all(runs);
  expect(order).toEqual(["m1", "m2", "m3"]);
});

test("a cancelled waiter leaves the queue without a session and the next waiter is served", async () => {
  const { provider, runtime } = await setup({ maxSessions: 1 });
  const { engine, inspector } = recorded(runtime);
  const held = Promise.withResolvers<undefined>();
  const entered = Promise.withResolvers<undefined>();
  provider.setResponses([
    async () => {
      entered.resolve(undefined);
      await held.promise;
      return submit();
    },
    submit(),
  ]);
  const first = engine.invoke("classify", query);
  await entered.promise;
  const controller = new AbortController();
  const cancelled = await engine.start("classify", query, { signal: controller.signal });
  const last = engine.invoke("classify", query);
  await vi.waitFor(() => {
    expect(runtime.stats().waiting).toBe(2);
  });
  controller.abort();
  await expect(cancelled.result).rejects.toMatchObject({ code: codes.cancelled });
  expect(runtime.stats()).toMatchObject({ active: 1, waiting: 1, opened: 1 });
  held.resolve(undefined);
  await vi.waitFor(
    () => {
      expect(runtime.stats().opened).toBe(2);
    },
    { timeout: 1000 },
  );
  await expect(Promise.all([first, last])).resolves.toHaveLength(2);
  await cancelled.settled;
  expect((await inspector.tree(cancelled.runId))?.status).toBe("cancelled");
  expect(provider.state.callCount).toBe(2);
});

test("a waiter still queued at its deadline fails with timeout and opens nothing", async () => {
  const { provider, runtime } = await setup({ maxSessions: 1 });
  // Generous, because the second run must open a session and finish within it on a loaded machine.
  const engine = engineFor(runtime, [classifier, timed("quick", 500)]);
  const held = Promise.withResolvers<undefined>();
  const entered = Promise.withResolvers<undefined>();
  provider.setResponses([
    async () => {
      entered.resolve(undefined);
      await held.promise;
      return submit();
    },
    submit(),
  ]);
  const first = engine.invoke("classify", query);
  await entered.promise;
  await expect(engine.invoke("quick", query)).rejects.toMatchObject({ code: codes.timeout });
  expect(runtime.stats()).toMatchObject({ active: 1, waiting: 0, opened: 1 });
  held.resolve(undefined);
  await expect(first).resolves.toMatchObject({ output: answer });
  await expect(engine.invoke("quick", query)).resolves.toMatchObject({ output: answer });
  await vi.waitFor(() => {
    expect(runtime.stats()).toMatchObject({ active: 0, waiting: 0, opened: 2 });
  });
});

test("parents that fill the pool while their children wait all fail with timeout at their deadline", async () => {
  const { provider, runtime } = await setup({ maxSessions: 2 });
  const parent = { ...withLookup, manifest: { ...withLookup.manifest, limits: { timeoutMs: 200 } } };
  const engine = engineFor(runtime, [parent, child]);
  const held = Promise.withResolvers<undefined>();
  const unanswered = () => held.promise.then(() => submit());
  // A slot freed at the first deadline can serve a waiter that still has time left, which only its deadline may end.
  provider.setResponses([read(), read(), unanswered, unanswered, unanswered]);
  const started = performance.now();
  const runs = Array.from({ length: 3 }, () => engine.invoke("classify", query));
  const timedOut = { status: "rejected", reason: { code: codes.timeout } };
  try {
    await expect(Promise.allSettled(runs)).resolves.toMatchObject([timedOut, timedOut, timedOut]);
    // Far below a hang, which only the test timeout would end, and ten times the deadline.
    expect(performance.now() - started).toBeLessThan(2000);
  } finally {
    // The provider ignores a stop until its response settles, so nothing closes before this.
    held.resolve(undefined);
  }
  await vi.waitFor(() => {
    expect(runtime.stats()).toMatchObject({ active: 0, waiting: 0 });
  });
  await engine.close();
  await expect(runtime.close()).resolves.toBeUndefined();
});

test("a failed open hands its slot to the next waiter", async () => {
  const { runtime } = await setup({ maxSessions: 1 });
  const session = await runtime.createSession(config);
  const failing = runtime.createSession({ ...config, reasoningEffort: "high" });
  const next = runtime.createSession(config);
  expect(runtime.stats().waiting).toBe(2);
  await session.close();
  await expect(failing).rejects.toMatchObject({ code: codes.unavailable });
  await expect(pending(next)).resolves.not.toBe("still pending");
  await (await next).close();
  expect(runtime.stats()).toMatchObject({ active: 0, waiting: 0, opened: 2 });
});

test("a cap changed while sessions are open closes none, and a lowered one admits a waiter only under it", async () => {
  const { runtime } = await setup({ maxSessions: 2 });
  const first = await runtime.createSession(config);
  const second = await runtime.createSession(config);
  runtime.setMaxSessions(1);
  const next = runtime.createSession(config);
  expect(runtime.stats()).toMatchObject({ active: 2, waiting: 1, closed: 0 });
  await first.close();
  expect(runtime.stats()).toMatchObject({ active: 1, waiting: 1 });
  // Without a value the default of eight applies again, which admits the waiter at once.
  runtime.setMaxSessions();
  expect(runtime.stats()).toMatchObject({ active: 2, waiting: 0 });
  await Promise.all([second.close(), (await next).close()]);
  expect(runtime.stats()).toMatchObject({ active: 0, waiting: 0, opened: 3 });
});

test("an idle session that expires hands its slot to the next waiter", async () => {
  const { runtime } = await setup({ maxSessions: 1, idleMs: 50 });
  await runtime.createSession(config);
  const next = runtime.createSession(config);
  expect(runtime.stats().waiting).toBe(1);
  await expect(pending(next)).resolves.not.toBe("still pending");
  expect(runtime.stats()).toMatchObject({ active: 1, waiting: 0, expired: 1 });
  await (await next).close();
});

test("closing the driver rejects every waiter with closed and still settles", async () => {
  const { runtime } = await setup({ maxSessions: 1 });
  await runtime.createSession(config);
  const waiters = [runtime.createSession(config), runtime.run({ ...config, prompt: "go" })];
  expect(runtime.stats().waiting).toBe(2);
  const closing = runtime.close();
  const closed = { status: "rejected", reason: { code: codes.closed } };
  await expect(Promise.allSettled(waiters)).resolves.toMatchObject([closed, closed]);
  await expect(closing).resolves.toBeUndefined();
  expect(runtime.stats()).toMatchObject({ active: 0, waiting: 0, opened: 1, closed: 1 });
});

test("a run that waited for a session still gets its whole timeout", async () => {
  // Waiting and running each take half the timeout on a clock the test moves forward, so real delays cannot
  // decide the outcome. Real time only has to stay under the other 1000 ms of each phase.
  const now = performance.now.bind(performance);
  let skew = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now() + skew);
  onTestFinished(() => {
    clock.mockRestore();
  });
  const { provider, runtime } = await setup({ maxSessions: 1 });
  const engine = engineFor(runtime, [classifier, timed("timed", 2000)]);
  const held = Promise.withResolvers<undefined>();
  const entered = Promise.withResolvers<undefined>();
  provider.setResponses([
    async () => {
      entered.resolve(undefined);
      await held.promise;
      return submit();
    },
    () => {
      skew += 1000;
      return submit();
    },
  ]);
  const first = engine.invoke("classify", query);
  await entered.promise;
  const started = performance.now();
  const waited = engine.invoke("timed", query);
  await vi.waitFor(() => {
    expect(runtime.stats().waiting).toBe(1);
  });
  skew += 1000;
  held.resolve(undefined);
  await expect(waited).resolves.toMatchObject({ output: answer });
  expect(performance.now() - started).toBeGreaterThan(2000);
  await first;
});

test("a waiter whose signal aborts as it is granted passes the slot on and opens nothing", async () => {
  const { runtime } = await setup({ maxSessions: 1 });
  const held = await runtime.createSession(config);
  const controller = new AbortController();
  const waiting = runtime.run({ ...config, prompt: "go", signal: controller.signal });
  const next = runtime.createSession(config);
  expect(runtime.stats().waiting).toBe(2);
  // Closing an idle session grants the slot synchronously, before the waiter has resumed.
  void held.close();
  controller.abort();
  await expect(waiting).rejects.toMatchObject({ code: codes.cancelled });
  expect(runtime.stats()).toMatchObject({ active: 1, waiting: 0 });
  await (await next).close();
  expect(runtime.stats()).toMatchObject({ active: 0, waiting: 0, opened: 2 });
});

test("a request whose signal has already aborted opens nothing, with or without a free slot", async () => {
  const { runtime } = await setup({ maxSessions: 1 });
  const signal = AbortSignal.abort();
  await expect(runtime.run({ ...config, prompt: "go", signal })).rejects.toMatchObject({ code: codes.cancelled });
  expect(runtime.stats()).toMatchObject({ active: 0, waiting: 0, opened: 0 });
  const held = await runtime.createSession(config);
  await expect(runtime.run({ ...config, prompt: "go", signal })).rejects.toMatchObject({ code: codes.cancelled });
  expect(runtime.stats()).toMatchObject({ active: 1, waiting: 0, opened: 1 });
  await held.close();
});

test("a task granted its session as its deadline passes fails with timeout and opens nothing", async () => {
  const { runtime } = await setup({ maxSessions: 1 });
  const held = await runtime.createSession(config);
  // Registered before the pool's own listener, so the slot is granted within the abort that ends the task.
  const driver: TaskDriver = {
    versions: runtime.versions,
    close: () => runtime.close(),
    open(artifact, contract, invocation) {
      addAbortListener(invocation.signal, () => void held.close());
      return runtime.open(artifact, contract, invocation);
    },
  };
  const store = inMemoryRunStore();
  const engine = createEngine({
    tasks: inMemoryCatalog([timed("quick", 100)]),
    drivers: { inference: driver },
    history: { store, canRead: () => true },
    policy: () => true,
  });
  onTestFinished(() => engine.close());
  const { runId, result, settled } = await engine.start("quick", query);
  await expect(result).rejects.toMatchObject({ code: codes.timeout });
  await settled;
  const events = (await store.read(runId))?.events ?? [];
  expect(events.find(event => event.type === "finished")).toMatchObject({ status: "failed", error: codes.timeout });
  expect(runtime.stats()).toMatchObject({ active: 0, waiting: 0, opened: 1 });
});

test("a session request is read once, so edits made while it waits never reach the backend", async () => {
  const seen: unknown[] = [];
  const conversation: Conversation = { prompt: () => Promise.reject(new Error("unused")), dispose: () => undefined };
  const open = vi.fn<Backend["open"]>(options => {
    seen.push({ model: options.model, instructions: options.instructions?.length });
    return Promise.resolve(conversation);
  });
  const runtime = createHost({ models: [], open, settle: () => Promise.resolve() }, { maxSessions: 1 });
  onTestFinished(() => runtime.close());
  const requests = [0, 1].map(() => ({ model: "faux/faux-1", instructions: "safe" }));
  const sessions = requests.map(request => runtime.createSession(request));
  for (const request of requests) {
    request.model = "other/model";
    request.instructions = "x".repeat(32769);
  }
  await (await sessions[0])?.close();
  await (await sessions[1])?.close();
  expect(seen).toEqual([0, 1].map(() => ({ model: "faux/faux-1", instructions: 4 })));
});

test.each([
  ["duplicate tool names", [tool(() => null), tool(() => null)]],
  ["an invalid tool input schema", [{ ...tool(() => null), inputSchema: { type: "string" } }]],
])("a session request with %s is rejected without waiting for a slot", async (_, tools) => {
  const { runtime } = await setup({ maxSessions: 1 });
  const held = await runtime.createSession(config);
  await expect(settledNow(runtime.createSession({ ...config, tools }))).resolves.toMatchObject({ code: codes.invalid });
  expect(runtime.stats()).toMatchObject({ active: 1, waiting: 0, opened: 1 });
  await held.close();
});

test.each([
  ["an empty prompt", { prompt: "" }],
  ["an invalid output schema", { prompt: "go", outputSchema: { type: "string" } }],
])("a run with %s is rejected without waiting for or opening a session", async (_, input) => {
  const { runtime } = await setup({ maxSessions: 1 });
  await expect(settledNow(runtime.run({ ...config, ...input }))).resolves.toMatchObject({ code: codes.invalid });
  expect(runtime.stats()).toMatchObject({ active: 0, waiting: 0, opened: 0 });
  const held = await runtime.createSession(config);
  await expect(settledNow(runtime.run({ ...config, ...input }))).resolves.toMatchObject({ code: codes.invalid });
  expect(runtime.stats()).toMatchObject({ active: 1, waiting: 0, opened: 1 });
  await held.close();
});

test("a direct run waiting for a session fails with cancelled as soon as its signal aborts", async () => {
  const { runtime } = await setup({ maxSessions: 1 });
  const held = await runtime.createSession(config);
  const controller = new AbortController();
  const waiting = runtime.run({ ...config, prompt: "go", signal: controller.signal });
  expect(runtime.stats().waiting).toBe(1);
  controller.abort();
  await expect(settledNow(waiting)).resolves.toMatchObject({ code: codes.cancelled });
  expect(runtime.stats()).toMatchObject({ active: 1, waiting: 0, opened: 1 });
  await held.close();
});

test("a waiter that is served leaves no abort listener on its signal", async () => {
  const { provider, runtime } = await setup({ maxSessions: 1 });
  provider.setResponses([fauxAssistantMessage("done")]);
  const held = await runtime.createSession(config);
  const controller = new AbortController();
  const listeners = () => getEventListeners(controller.signal, "abort").length;
  const waiting = runtime.run({ ...config, prompt: "go", signal: controller.signal });
  expect(listeners()).toBe(1);
  await held.close();
  await expect(waiting).resolves.toMatchObject({ type: "text", text: "done" });
  expect(listeners()).toBe(0);
});

test.each([
  ["while it waits for a slot that is freed in the same turn", true],
  ["in the turn it is given a free slot", false],
])("a request cancelled %s opens no backend session and gives its slot back", async (_, wait) => {
  const conversation: Conversation = { prompt: () => Promise.reject(new Error("unused")), dispose: () => undefined };
  const open = vi.fn<Backend["open"]>(() => Promise.resolve(conversation));
  const runtime = createHost({ models: [], open, settle: () => Promise.resolve() }, { maxSessions: 1 });
  onTestFinished(() => runtime.close());
  const held = wait ? await runtime.createSession(config) : undefined;
  const controller = new AbortController();
  const cancelled = runtime.run({ ...config, prompt: "go", signal: controller.signal });
  if (held) {
    void held.close();
    queueMicrotask(() => {
      controller.abort();
    });
  } else {
    controller.abort();
  }
  await expect(cancelled).rejects.toMatchObject({ code: codes.cancelled });
  expect(open).toHaveBeenCalledTimes(held ? 1 : 0);
  expect(runtime.stats()).toMatchObject({ active: 0, waiting: 0 });
  await (await runtime.createSession(config)).close();
});
