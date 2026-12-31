import { once } from "node:events";
import { setImmediate } from "node:timers/promises";

import { Error as LibraryError } from "@dbos-inc/dbos-sdk";
import { DBOSExecutor } from "@dbos-inc/dbos-sdk/internal/dbos-executor";
import { afterEach, expect, onTestFinished, vi } from "vitest";

import { executionEnd } from "../../dist/durable/library.js";
import { attemptsWith, type BodyAttempt, type RunBody } from "../../dist/durable/workflow.js";
import { durableTest } from "../support/durable/test.ts";
import type { DurableWorker } from "../support/durable/worker.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

/** The library asks this whether a run was cancelled. */
function answering(durable: DurableWorker, answer: () => Promise<void>) {
  const library = DBOSExecutor.globalInstance?.systemDatabase;
  if (durable.runs().state.status !== "running" || !library) {
    throw new Error("The library is not launched");
  }
  return vi.spyOn(library, "checkIfCanceled").mockImplementation(answer);
}

/** An attempt at a run whose first check is answered so, with what its body was given and how it settled. */
async function attempted(durable: DurableWorker, body: RunBody, check = () => Promise.resolve()) {
  const asked = answering(durable, check);
  const attempts = attemptsWith(body);
  const settled = vi.fn();
  attempts.execute("one", ["input"], () => Promise.resolve()).then(settled, settled);
  await setImmediate();
  return { ...attempts, asked, settled };
}

/** The turns in which an attempt that has ended is no longer counted. */
async function afterTurns() {
  await setImmediate();
  await setImmediate();
}

const stoppedYet = (stopped: Promise<unknown>) => Promise.race([stopped.then(() => true), setImmediate(false)]);

durableTest("an attempt counts until it parks, however often it does", async ({ durable }) => {
  const cleaned = Promise.withResolvers<undefined>();
  const body = async (_id: string, _input: string, _closing: AbortSignal, { park }: BodyAttempt) => {
    await cleaned.promise;
    void park();
    return park();
  };
  const { underWay, settled, letRunsBegin, letNoMoreBegin } = await attempted(durable, body);
  letRunsBegin();
  await setImmediate();
  expect(underWay.count()).toBe(1);
  const endOther = underWay.begin();
  letNoMoreBegin();
  const stopped = underWay.stopped();
  expect(await stoppedYet(stopped)).toBe(false);
  expect(underWay.count()).toBe(2);
  cleaned.resolve(undefined);
  await afterTurns();
  expect(underWay.count()).toBe(1);
  expect(await stoppedYet(stopped)).toBe(false);
  endOther();
  expect(await stoppedYet(stopped)).toBe(true);
  expect(settled).not.toHaveBeenCalled();
});

durableTest("a run that waits to begin does not count, and never begins once the runs close", async ({ durable }) => {
  const body = vi.fn(() => Promise.resolve(""));
  const { underWay, asked, settled, letRunsBegin, letNoMoreBegin } = await attempted(durable, body);
  expect(underWay.count()).toBe(0);
  letNoMoreBegin();
  expect(await stoppedYet(underWay.stopped())).toBe(true);
  letRunsBegin();
  await setImmediate();
  expect(
    [underWay.count(), asked, body, settled].map(what => (typeof what === "number" ? what : what.mock.calls)),
  ).toEqual([0, [], [], []]);
});

const broken = new Error("the database is broken");
const cancelled = new LibraryError.DBOSWorkflowCancelledError("one");

durableTest.for([
  { end: "is answered", say: () => undefined, ends: [] },
  {
    end: "fails",
    say: () => {
      throw broken;
    },
    ends: [],
  },
  {
    end: "finds the run cancelled",
    say: () => {
      throw cancelled;
    },
    ends: [[cancelled]],
  },
])("a first check counts while the runs close, until it $end", async ({ say, ends }, { durable }) => {
  const asked = Promise.withResolvers<undefined>();
  const body = vi.fn(() => Promise.resolve(""));
  const { underWay, settled, letRunsBegin, letNoMoreBegin } = await attempted(durable, body, () =>
    asked.promise.then(say),
  );
  letRunsBegin();
  await setImmediate();
  letNoMoreBegin();
  const stopped = underWay.stopped();
  expect(await stoppedYet(stopped)).toBe(false);
  asked.resolve(undefined);
  await afterTurns();
  expect(await stoppedYet(stopped)).toBe(true);
  expect(underWay.count()).toBe(0);
  expect(body).not.toHaveBeenCalled();
  expect(settled.mock.calls).toEqual(ends);
});

durableTest.for([
  { end: "returns", settle: () => Promise.resolve("output"), ends: ["output"] },
  { end: "throws", settle: () => Promise.reject(broken), ends: [broken] },
])("an attempt whose body $end counts until then", async ({ settle, ends }, { durable }) => {
  const gate = Promise.withResolvers<undefined>();
  const { underWay, settled, letRunsBegin } = await attempted(durable, () => gate.promise.then(settle));
  letRunsBegin();
  await setImmediate();
  expect(underWay.count()).toBe(1);
  gate.resolve(undefined);
  await afterTurns();
  expect(underWay.count()).toBe(0);
  expect(settled.mock.calls).toEqual([ends]);
});

/** Execute a run as the library does, which lists each execution before that begins and tracks it from then on. */
function executedByLibrary({ execute }: ReturnType<typeof attemptsWith>, input: string) {
  const library = DBOSExecutor.globalInstance?.systemDatabase;
  if (!library) {
    throw new Error("The library is not launched");
  }
  const entry = library.registerRunningWorkflow("one");
  onTestFinished(entry.release);
  library.trackRunningWorkflow("one", entry, execute("one", [input], executionEnd("one")));
}

durableTest("a parked attempt holds no other attempt at its run, and none waits for its end", async ({ durable }) => {
  const gate = Promise.withResolvers<string>();
  const body: RunBody = async (_id, input, closing, { park }) => {
    if (input === "returns") {
      return gate.promise;
    }
    await once(closing, "abort");
    return park();
  };
  const attempts = attemptsWith(body);
  answering(durable, () => Promise.resolve());
  attempts.letRunsBegin();
  executedByLibrary(attempts, "parks");
  executedByLibrary(attempts, "returns");
  await setImmediate();
  expect(attempts.underWay.count()).toBe(2);
  attempts.letNoMoreBegin();
  await afterTurns();
  expect(attempts.underWay.count()).toBe(1);
  gate.resolve("");
  await afterTurns();
  expect(attempts.underWay.count()).toBe(0);
});

durableTest("a run whose gate closed is under way until all it did is stored", async ({ durable }) => {
  const stored = Promise.withResolvers<undefined>();
  const begun = vi.fn();
  const body: RunBody = (_id, _input, _closing, { fence, storing }) => {
    const end = storing.begin();
    void stored.promise.then(end);
    begun(fence.refuse);
    return Promise.reject(cancelled);
  };
  const { attempts, settled, letRunsBegin } = await attempted(durable, body);
  await attempts.closeGate("one");
  letRunsBegin();
  await afterTurns();
  expect(settled.mock.calls).toEqual([[cancelled]]);
  expect(begun.mock.calls[0]?.[0]).toThrow("asked to be cancelled");
  expect(attempts.isUnderWay("one")).toBe(true);
  stored.resolve(undefined);
  await afterTurns();
  expect(attempts.isUnderWay("one")).toBe(false);
});
