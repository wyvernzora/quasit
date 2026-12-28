import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { codes, inMemoryRunStore, type Invocation, type JsonObject } from "@quasit/core";

import { fixture } from "../support/budget.js";

// The deadline reads performance.now() and arms setTimeout. Both run on a fake clock that only the test advances.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
/** Watch work from the start. The check reports how it settled, or that it is still pending, once callbacks ran. */
function watch(work: Promise<unknown>) {
  let state: unknown = "still pending";
  void work.then(
    () => (state = "resolved"),
    (error: unknown) => (state = error),
  );
  return () =>
    new Promise(resolve => {
      setImmediate(() => {
        resolve(state);
      });
    });
}

type Run = (handle: Invocation, name: string, input: JsonObject) => Promise<JsonObject>;

/** The budget fixture, with a driver whose `open` first runs `opening` for the named task. */
function slowOpen(run: Run, opening: (name: string) => Promise<unknown>, root: JsonObject, child: JsonObject = {}) {
  const ran: string[] = [];
  const test = fixture(run, {}, child, undefined, root);
  const { open, dispose } = test;
  open.mockImplementation(async (_, { name }, handle) => {
    await opening(name);
    return {
      run(input) {
        ran.push(name);
        return run(handle, name, input);
      },
      dispose,
    };
  });
  return { ...test, ran };
}

it("gives a task its whole timeout to run after an open that took most of it", async () => {
  const { engine } = slowOpen(
    async () => {
      await sleep(100);
      return {};
    },
    () => sleep(100),
    { timeoutMs: 150 },
  );
  const running = engine.invoke("root", {});
  await vi.advanceTimersByTimeAsync(200);
  await expect(running).resolves.toMatchObject({ output: {} });
  await engine.close();
});

it("fails a task with timeout when its open outlasts the timeout", async () => {
  const { engine, ran } = slowOpen(
    () => Promise.resolve({}),
    () => sleep(200),
    { timeoutMs: 100 },
  );
  const settled = watch(engine.invoke("root", {}));
  await vi.advanceTimersByTimeAsync(100);
  await expect(settled()).resolves.toMatchObject({ code: codes.timeout });
  await vi.advanceTimersByTimeAsync(100);
  await engine.close();
  expect(ran).toEqual([]);
});

it("fails a task with timeout when a blocking open outlasts the timer that would have stopped it", async () => {
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  const { engine, ran } = slowOpen(
    () => Promise.resolve({}),
    () => {
      // Synchronous work moves the clock past the deadline without letting the timer fire.
      clock.mockReturnValue(150);
      return Promise.resolve();
    },
    { timeoutMs: 100 },
  );
  await expect(engine.invoke("root", {})).rejects.toMatchObject({ code: codes.timeout });
  await engine.close();
  expect(ran).toEqual([]);
});

it("reports the restarted clock in invocation.limits", async () => {
  let seen = 0;
  const { engine } = slowOpen(
    ({ limits }) => {
      seen = limits.timeoutMs;
      return Promise.resolve({});
    },
    () => sleep(100),
    { timeoutMs: 1000 },
  );
  const running = engine.invoke("root", {});
  await vi.advanceTimersByTimeAsync(100);
  await running;
  expect(seen).toBe(1000);
  await engine.close();
});

it("never lets a child's restart outlast its parent's deadline", async () => {
  let signal: AbortSignal | undefined;
  const { engine, ran } = slowOpen(
    async ({ call, signal: own }, name) => {
      if (name === "root") {
        return call("child", {});
      }
      signal = own;
      await sleep(500);
      return {};
    },
    name => sleep(name === "child" ? 100 : 0),
    { timeoutMs: 150 },
  );
  const settled = watch(engine.invoke("root", {}));
  await vi.advanceTimersByTimeAsync(150);
  await expect(settled()).resolves.toMatchObject({ code: codes.timeout });
  expect(ran).toEqual(["root", "child"]);
  expect(signal?.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(500);
  await engine.close();
});

it("caps a child's restarted timeout at its parent's deadline when no timer could fire", async () => {
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  const store = inMemoryRunStore();
  let seen = 0;
  const { engine, open, dispose } = fixture(() => Promise.resolve({}), {}, {}, { store }, { timeoutMs: 100 });
  open.mockImplementation((_, { name }, handle) => {
    if (name === "child") {
      clock.mockReturnValue(60);
    }
    return Promise.resolve({
      run() {
        if (name === "root") {
          return handle.call("child", {});
        }
        seen = handle.limits.timeoutMs;
        // Synchronous work passes the parent's deadline before its timer can fire, then fails on its own.
        clock.mockReturnValue(110);
        return Promise.reject(new Error("Child failed"));
      },
      dispose,
    });
  });
  const { runId, result, settled } = await engine.start("root", {});
  await expect(result).rejects.toMatchObject({ code: codes.timeout });
  await settled;
  expect(seen).toBe(40);
  const events = (await store.read(runId))?.events ?? [];
  const child = events.find(event => event.type === "started" && event.name === "child");
  const finished = events.find(
    event => event.type === "finished" && child?.type === "started" && event.invocationId === child.invocationId,
  );
  expect(finished).toMatchObject({ status: "failed", error: codes.timeout });
  await engine.close();
});

it("does not revive a task cancelled while it was opening", async () => {
  const opened = Promise.withResolvers<undefined>();
  const entered = Promise.withResolvers<undefined>();
  const controller = new AbortController();
  const { engine, ran, dispose } = slowOpen(
    () => Promise.resolve({}),
    () => {
      entered.resolve(undefined);
      return opened.promise;
    },
    { timeoutMs: 1000 },
  );
  const { result, settled } = await engine.start("root", {}, { signal: controller.signal });
  await entered.promise;
  controller.abort();
  await expect(result).rejects.toMatchObject({ code: codes.cancelled });
  opened.resolve(undefined);
  await settled;
  expect(ran).toEqual([]);
  expect(dispose).toHaveBeenCalledTimes(1);
  await engine.close();
});
