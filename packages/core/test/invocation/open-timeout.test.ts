import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { codes } from "@quasit/core";

import { latch, settledOf } from "../support/held.js";
import { attempt, outline } from "../support/journal.js";
import { callOf } from "../support/recording/observations.js";
import { sleep } from "../support/run-time.js";
import { taskTree } from "../support/task-tree.js";

// The deadline reads performance.now() and arms setTimeout. Both run on a fake clock that only the test advances.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("gives a task its whole timeout to run after an open that took most of it", async () => {
  const tree = taskTree(
    async () => {
      await sleep(100);
      return {};
    },
    { root: { timeoutMs: 150 } },
  );
  const { result } = attempt({ ...tree, opening: () => sleep(100) });
  await vi.advanceTimersByTimeAsync(200);
  await expect(result).resolves.toEqual({});
});

it("fails a task with timeout when its open outlasts the timeout", async () => {
  const ran = vi.fn(() => Promise.resolve({}));
  const tree = taskTree(ran, { root: { timeoutMs: 100 } });
  const run = attempt({ ...tree, opening: () => sleep(200) });
  await vi.advanceTimersByTimeAsync(99);
  expect(await settledOf(run)).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  await expect(run.response).rejects.toMatchObject({ code: codes.timeout });
  await expect(run.result).rejects.toMatchObject({ code: codes.timeout });
  expect(run.disposed).toEqual([]);
  await vi.advanceTimersByTimeAsync(100);
  await run.settled;
  expect(ran).not.toHaveBeenCalled();
  expect(run.disposed).toEqual(["root"]);
});

it("fails a task with timeout when a blocking open outlasts the timer that would have stopped it", async () => {
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  const ran = vi.fn(() => Promise.resolve({}));
  const opening = () => {
    // Synchronous work moves the clock past the deadline without letting the timer fire.
    clock.mockReturnValue(150);
    return Promise.resolve();
  };
  const { result, settled } = attempt({ ...taskTree(ran, { root: { timeoutMs: 100 } }), opening });
  await expect(result).rejects.toMatchObject({ code: codes.timeout });
  await settled;
  expect(ran).not.toHaveBeenCalled();
});

it("reports the restarted clock in invocation.limits", async () => {
  let seen = 0;
  const tree = taskTree(
    ({ limits }) => {
      seen = limits.timeoutMs;
      return Promise.resolve({});
    },
    { root: { timeoutMs: 1000 } },
  );
  const { result } = attempt({ ...tree, opening: () => sleep(100) });
  await vi.advanceTimersByTimeAsync(100);
  await result;
  expect(seen).toBe(1000);
});

it("never lets a child's restart outlast its parent's deadline", async () => {
  const ran: string[] = [];
  const childRuns = Promise.withResolvers<AbortSignal>();
  const tree = taskTree(
    async ({ call, signal }, name) => {
      ran.push(name);
      if (name === "root") {
        return call("child", {});
      }
      childRuns.resolve(signal);
      await sleep(500);
      return {};
    },
    { root: { timeoutMs: 150 } },
  );
  const childOpens = Promise.withResolvers<undefined>();
  const opening = (name: string) => {
    if (name !== "child") {
      return Promise.resolve();
    }
    childOpens.resolve(undefined);
    return sleep(100);
  };
  const run = attempt({ ...tree, opening });
  await childOpens.promise;
  await vi.advanceTimersByTimeAsync(100);
  const signal = await childRuns.promise;
  await vi.advanceTimersByTimeAsync(49);
  expect(await settledOf(run)).toEqual([]);
  expect(signal.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  await expect(run.response).rejects.toMatchObject({ code: codes.timeout });
  expect(ran).toEqual(["root", "child"]);
  expect(signal.aborted).toBe(true);
  // The child takes no notice, and its caller's end waits for it.
  expect(await settledOf(run)).toEqual(["response"]);
  await vi.advanceTimersByTimeAsync(500);
  await expect(run.result).rejects.toMatchObject({ code: codes.timeout });
  await run.settled;
});

it("caps a child's restarted timeout at its parent's deadline when no timer could fire", async () => {
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  let seen = 0;
  const tree = taskTree(
    ({ call, limits }, name) => {
      if (name === "root") {
        return call("child", {});
      }
      seen = limits.timeoutMs;
      // Synchronous work passes the parent's deadline before its timer can fire, then fails on its own.
      clock.mockReturnValue(110);
      return Promise.reject(new Error("Child failed"));
    },
    { root: { timeoutMs: 100 } },
  );
  const opening = (name: string) => {
    if (name === "child") {
      clock.mockReturnValue(60);
    }
    return Promise.resolve();
  };
  const { result, settled, journal } = attempt({ ...tree, opening });
  await expect(result).rejects.toMatchObject({ code: codes.timeout });
  await settled;
  expect(seen).toBe(40);
  expect(callOf(journal.records, "child").answer?.body).toMatchObject({ status: "failed", error: codes.timeout });
});

it("does not revive a task cancelled while it was opening", async () => {
  const held = latch();
  const controller = new AbortController();
  const ran = vi.fn(() => Promise.resolve({}));
  const tree = taskTree(ran, { root: { timeoutMs: 1000 } });
  const run = attempt({ ...tree, opening: held.pass }, [], { signal: controller.signal });
  await held.reached;
  controller.abort();
  await expect(run.result).rejects.toMatchObject({ code: codes.cancelled });
  expect(await settledOf(run)).toEqual(["response", "result"]);
  expect(run.signals.map(({ aborted }) => aborted)).toEqual([true]);
  held.resolve(undefined);
  await run.settled;
  expect(ran).not.toHaveBeenCalled();
  expect(run.disposed).toEqual(["root"]);
  expect(outline(run.journal.records)).toEqual(["0 open 0", "1 enter 0"]);
});
