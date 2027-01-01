import { afterEach, expect, it, vi } from "vitest";

import { codes, type Invocation, type JsonObject } from "@quasit/core";

import { goOn, latch, settledOf } from "../support/held.js";
import { attempt, ending, outline } from "../support/journal.js";
import { callOf, callsOf } from "../support/recording/observations.js";
import { taskTree } from "../support/task-tree.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const written = "storage/write";
const timedOut = { status: "failed", error: codes.timeout, message: "Invocation timed out", chargedBytes: 0 };

it("leaves a write that was cut off without an answer, rejects late output and revokes every handle", async () => {
  const entered = Promise.withResolvers<AbortSignal>();
  const reply = Promise.withResolvers<JsonObject>();
  const controller = new AbortController();
  const handles: Invocation[] = [];
  const tree = taskTree((handle, name) => {
    handles.push(handle);
    return handle.call(name === "root" ? "child" : "write", {});
  });
  tree.write.mockImplementationOnce((_, signal) => {
    entered.resolve(signal);
    return reply.promise;
  });
  const { result, settled, journal, disposed } = attempt(tree, [], { signal: controller.signal });
  const signal = await entered.promise;
  controller.abort("private");
  await expect(result).rejects.toMatchObject({ code: codes.cancelled, message: "Invocation cancelled" });
  expect(signal.aborted).toBe(true);
  for (const handle of handles) {
    expect(handle.signal.aborted).toBe(true);
    await expect(handle.call("write", {})).rejects.toMatchObject({ code: codes.tool });
  }
  reply.resolve({ done: true });
  await settled;
  expect(disposed.toSorted()).toEqual(["child", "root"]);
  expect(tree.write).toHaveBeenCalledOnce();
  // That it was sent is all that is known of it, also once the tool has answered.
  const calls = callsOf(journal.records, written);
  expect(calls).toMatchObject([{ issue: { step: { subject: { alias: "write" } } } }]);
  expect(calls[0]?.answer).toBeUndefined();
  expect(outline(journal.records)).toEqual(["0 open 0", "1 enter 0", "2 open 0/0", "3 enter 0/0", "4 open 0/0/0"]);
});

it("rejects every call that waits when the run is cancelled, and begins none of them", async () => {
  const entered = Promise.withResolvers<undefined>();
  const held = Promise.withResolvers<JsonObject>();
  const controller = new AbortController();
  const ran: unknown[] = [];
  let waiters: Promise<unknown>[] = [];
  const tree = taskTree(async ({ call }, name, input) => {
    if (name === "child") {
      ran.push(input.n);
      entered.resolve(undefined);
      return held.promise;
    }
    waiters = [0, 1, 2].map(n => call("child", { n }).catch((error: unknown) => error));
    await Promise.all(waiters);
    return {};
  });
  const { result, settled, journal } = attempt(tree, [], { signal: controller.signal });
  await entered.promise;
  controller.abort();
  await expect(result).rejects.toMatchObject({ code: codes.cancelled });
  // They hear of it while the first child still goes on.
  expect(await Promise.all(waiters)).toMatchObject(Array(3).fill({ code: codes.cancelled }));
  held.resolve({});
  await settled;
  expect(ran).toEqual([0]);
  expect(callsOf(journal.records, "child").map(({ answer }) => answer)).toEqual(Array(3).fill(undefined));
});

it("rejects a timed out provider promptly but drains its late reply before it settles", async () => {
  vi.useFakeTimers();
  const provider = Promise.withResolvers<JsonObject>();
  const entered = Promise.withResolvers<Invocation>();
  const tree = taskTree(
    handle => {
      handle.reserveModelRequest?.();
      entered.resolve(handle);
      return provider.promise;
    },
    { host: { timeoutMs: 50 } },
  );
  const run = attempt(tree);
  const handle = await entered.promise;
  await vi.advanceTimersByTimeAsync(50);
  await expect(run.response).rejects.toMatchObject({ code: codes.timeout });
  await expect(run.result).rejects.toMatchObject({ code: codes.timeout });
  expect(handle.signal.aborted).toBe(true);
  expect(await settledOf(run)).toEqual(["response", "result"]);
  expect(run.disposed).toEqual([]);
  provider.resolve({ late: true });
  await run.settled;
  expect(run.disposed).toEqual(["root"]);
  expect(callOf(run.journal.records, "root").answer?.body).toMatchObject({ status: "failed", error: codes.timeout });
});

it("a shorter child timeout wakes the parent but lets it call nothing until cleanup", async () => {
  vi.useFakeTimers();
  const entered = Promise.withResolvers<Invocation>();
  const provider = Promise.withResolvers<JsonObject>();
  const resumed = Promise.withResolvers<undefined>();
  const tree = taskTree(
    async (handle, name) => {
      if (name === "child") {
        entered.resolve(handle);
        return provider.promise;
      }
      await expect(handle.call("child", {})).rejects.toMatchObject({ code: codes.timeout });
      const waiting = handle.call("write", {});
      resumed.resolve(undefined);
      await waiting;
      return { recovered: true };
    },
    { host: { maxConcurrency: 1, timeoutMs: 500 }, child: { timeoutMs: 20 } },
  );
  const { result, journal } = attempt(tree);
  const handle = await entered.promise;
  expect(handle.limits.timeoutMs).toBe(20);
  await vi.advanceTimersByTimeAsync(20);
  await resumed.promise;
  await goOn();
  expect(tree.write).not.toHaveBeenCalled();
  provider.resolve({});
  await expect(result).resolves.toEqual({ recovered: true });
  expect(tree.write).toHaveBeenCalledOnce();
  expect(callOf(journal.records, "child").answer?.body).toMatchObject({ status: "failed", error: codes.timeout });
});

it("preserves a validated result and completed write if cancellation arrives during disposal", async () => {
  const held = latch();
  const controller = new AbortController();
  const tree = taskTree(({ call }) => call("write", { done: true }));
  const run = attempt({ ...tree, disposing: held.pass }, [], { signal: controller.signal });
  await held.reached;
  await expect(run.result).resolves.toEqual({ done: true });
  controller.abort();
  expect(await settledOf(run)).toEqual(["response", "result"]);
  held.resolve(undefined);
  await run.settled;
  expect(await run.result).toEqual({ done: true });
  expect(tree.write).toHaveBeenCalledOnce();
  const ended = callsOf(run.journal.records).map(({ answer }) => answer?.body);
  expect(ended).toMatchObject(Array(2).fill({ status: "succeeded", output: { done: true } }));
});

it("rejects already aborted work without opening a driver", async () => {
  const signal = AbortSignal.abort();
  const { result, settled, opened, journal } = attempt(
    taskTree(() => Promise.resolve({})),
    [],
    { signal },
  );
  await expect(result).rejects.toMatchObject({ code: codes.cancelled });
  await settled;
  expect(opened).toEqual([]);
  expect(journal.records).toEqual([]);
});

it("propagates a child's timeout while the child's provider is still drained", async () => {
  vi.useFakeTimers();
  const provider = Promise.withResolvers<JsonObject>();
  const entered = Promise.withResolvers<undefined>();
  const tree = taskTree(
    (handle, name) => {
      if (name === "root") {
        return handle.call("child", {});
      }
      entered.resolve(undefined);
      return provider.promise;
    },
    { host: { timeoutMs: 500 }, child: { timeoutMs: 20 } },
  );
  const run = attempt(tree);
  await entered.promise;
  await vi.advanceTimersByTimeAsync(20);
  await expect(run.result).rejects.toMatchObject({ code: codes.timeout });
  expect(await settledOf(run)).toEqual(["response", "result"]);
  expect(run.disposed).not.toContain("child");
  provider.resolve({});
  await run.settled;
  expect(run.disposed.toSorted()).toEqual(["child", "root"]);
  const ended = callsOf(run.journal.records).map(({ answer }) => answer?.body);
  expect(ended).toMatchObject(Array(2).fill({ status: "failed", error: codes.timeout }));
});

it("keeps a known result if the deadline interrupts disposal and still waits for that", async () => {
  vi.useFakeTimers();
  const held = latch();
  const tree = taskTree(() => Promise.resolve({ receipt: 17 }), { host: { timeoutMs: 50 } });
  const run = attempt({ ...tree, disposing: held.pass });
  await held.reached;
  await vi.advanceTimersByTimeAsync(50);
  await expect(run.result).resolves.toEqual({ receipt: 17 });
  await expect(run.response).resolves.toEqual({ receipt: 17 });
  expect(await settledOf(run)).toEqual(["response", "result"]);
  held.resolve(undefined);
  await run.settled;
  expect(run.disposed).toEqual(["root"]);
});

it.each(["run", "dispose"])("charges the provider's final usage during %s", async phase => {
  vi.useFakeTimers();
  const entered = Promise.withResolvers<Invocation>();
  const reported = Promise.withResolvers<undefined>();
  const requested = vi.fn();
  let left = NaN;
  function report(handle: Invocation) {
    handle.emit({ type: "progress", text: "late" });
    handle.emit({ type: "usage", usage: { complete: false, input: 10 } });
    reported.resolve(undefined);
  }
  const tree = taskTree(
    async (handle, name) => {
      if (name === "root") {
        await expect(handle.call("child", {})).rejects.toMatchObject({ code: codes.timeout });
        await reported.promise;
        left = handle.limits.maxTokens;
        handle.reserveModelRequest?.();
        requested();
        return {};
      }
      handle.reserveModelRequest?.();
      entered.resolve(handle);
      await new Promise<undefined>(resolve => {
        handle.signal.addEventListener("abort", () => {
          resolve(undefined);
        });
      });
      if (phase === "run") {
        report(handle);
      }
      return {};
    },
    { host: { maxTokens: 10 }, child: { timeoutMs: 20 } },
  );
  const disposing = async (name: string) => {
    if (name === "child" && phase === "dispose") {
      report(await entered.promise);
    }
  };
  const { result, settled } = attempt({ ...tree, disposing });
  const child = await entered.promise;
  await vi.advanceTimersByTimeAsync(20);
  await expect(result).rejects.toMatchObject({ code: codes.limit });
  await settled;
  report(child);
  expect(left).toBe(0);
  expect(requested).not.toHaveBeenCalled();
});

it.each([true, false])("fails a write that crosses the deadline before timers run (throw=%s)", async fail => {
  vi.useFakeTimers();
  const tree = taskTree(({ call }) => call("write", {}), { host: { timeoutMs: 50 } });
  tree.write.mockImplementationOnce(() => {
    vi.spyOn(performance, "now").mockReturnValue(100);
    if (fail) {
      throw new Error("unknown write result");
    }
    return Promise.resolve({ receipt: 17 });
  });
  const { result, journal } = attempt(tree);
  await expect(result).rejects.toMatchObject({ code: codes.timeout });
  expect(callOf(journal.records, written).answer?.body).toMatchObject(timedOut);
});

it("charges a usage report that detects a child timeout before the timer fires", async () => {
  vi.useFakeTimers();
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  const tree = taskTree(
    async (handle, name) => {
      if (name === "root") {
        await expect(handle.call("child", {})).rejects.toMatchObject({ code: codes.timeout });
        return { left: handle.limits.maxTokens };
      }
      handle.reserveModelRequest?.();
      clock.mockReturnValue(21);
      handle.emit({ type: "usage", usage: { complete: false, input: 10 } });
      return {};
    },
    { host: { maxTokens: 10 }, child: { timeoutMs: 20 } },
  );
  expect(await ending(attempt(tree).result)).toEqual({ left: 0 });
});

it("inherits the exact parent deadline across a fractional millisecond", async () => {
  vi.useFakeTimers();
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  const tree = taskTree(
    (handle, name) => {
      if (name === "root") {
        clock.mockReturnValue(0.4);
      }
      return handle.call(name === "root" ? "child" : "write", {});
    },
    { host: { timeoutMs: 100 } },
  );
  tree.write.mockImplementationOnce(() => {
    clock.mockReturnValue(100.2);
    return Promise.resolve({});
  });
  const { result, journal } = attempt(tree);
  await expect(result).rejects.toMatchObject({ code: codes.timeout });
  expect(callOf(journal.records, written).answer?.body).toMatchObject(timedOut);
});
