import { randomUUID } from "node:crypto";
import { addAbortListener, getEventListeners } from "node:events";

import { Error as LibraryError } from "@dbos-inc/dbos-sdk";
import { DBOSExecutor } from "@dbos-inc/dbos-sdk/internal/dbos-executor";
import { expect, it, onTestFinished, vi } from "vitest";

import { codes, type JsonObject, limitsFor, QuasitError, ReplayError } from "@quasit/core";

import { settle, type Stop } from "../../../dist/durable/host/attempt.js";
import { timeOver } from "../../../dist/durable/host/clock.js";
import { refuseLost, refuseLostInStep } from "../../../dist/durable/library.js";
import { RecordRefusal, refusalCodes } from "../../../dist/durable/refusal.js";
import { SafeFailure } from "../../../dist/durable/safe-failure.js";
import { envelopeOf, preparing } from "../../support/durable/evaluated.ts";
import { storedSteps } from "../../support/durable/recorded.ts";
import { durableTest } from "../../support/durable/test.ts";
import { logged } from "../../support/durable/traces.ts";
import type { DurableWorker } from "../../support/durable/worker.ts";
import { events, prepared } from "../../support/durable/world.ts";

/** An evaluation that a test ends by hand, and what happened to it in order. */
function evaluation(stopping = new AbortController()) {
  const seen: string[] = [];
  const result = Promise.withResolvers<JsonObject>();
  const settled = Promise.withResolvers<undefined>();
  const closing = new AbortController();
  let stop: Stop = () => undefined;
  const evaluate = (signal: AbortSignal, given: Stop) => {
    stop = given;
    addAbortListener(signal, () => {
      seen.push("aborted");
      result.reject(new QuasitError(codes.cancelled, "Invocation cancelled"));
    });
    return { result: result.promise, settled: settled.promise.then(() => undefined) };
  };
  const revoke = () => {
    seen.push("revoked");
  };
  const output = settle(evaluate, { closing: closing.signal, stopping: stopping.signal, revoke });
  output.then(
    () => seen.push("ended"),
    () => seen.push("failed"),
  );
  return {
    seen,
    result,
    settled,
    closing,
    output,
    stop: (error: unknown) => {
      stop(error);
    },
  };
}

const turn = () => new Promise(resolve => setImmediate(resolve));

it("an attempt that is stopped records nothing more, then aborts, and fails with the first error once all ended", async () => {
  const { seen, settled, output, stop } = evaluation();
  const first = new Error("first");
  stop(first);
  expect(seen).toEqual(["revoked", "aborted"]);
  stop(new Error("second"));
  await turn();
  expect(seen).toEqual(["revoked", "aborted", "revoked"]);
  settled.resolve(undefined);
  await expect(output).rejects.toBe(first);
});

it("an attempt whose evaluation failed and that is stopped at once fails with the evaluation's error", async () => {
  const { result, settled, output, stop } = evaluation();
  const first = new Error("first");
  result.reject(first);
  stop(new Error("second"));
  settled.resolve(undefined);
  await expect(output).rejects.toBe(first);
});

it("an attempt ends as its evaluation does, once all of it has stopped, and then records nothing more", async () => {
  const { seen, result, settled, output } = evaluation();
  result.resolve({ answer: 1 });
  await turn();
  expect(seen).toEqual([]);
  settled.resolve(undefined);
  await expect(output).resolves.toEqual({ answer: 1 });
  expect(seen).toEqual(["revoked", "ended"]);
});

it("a close aborts an attempt, which can still record until all of it has stopped", async () => {
  const { seen, settled, closing, output } = evaluation();
  closing.abort();
  await turn();
  expect(seen).toEqual(["aborted"]);
  settled.resolve(undefined);
  await expect(output).rejects.toMatchObject({ code: codes.cancelled });
});

it("what stops a run from outside ends its attempt as a tool's stop does, and is listened to until then", async () => {
  const stopping = new AbortController();
  const { seen, settled, output } = evaluation(stopping);
  stopping.abort(conflict);
  expect(seen).toEqual(["revoked", "aborted"]);
  settled.resolve(undefined);
  await expect(output).rejects.toBe(conflict);
  const going = new AbortController();
  const { result, settled: ended, output: answered } = evaluation(going);
  expect(getEventListeners(going.signal, "abort")).toHaveLength(1);
  result.resolve({ answer: 1 });
  ended.resolve(undefined);
  await expect(answered).resolves.toEqual({ answer: 1 });
  expect(getEventListeners(going.signal, "abort")).toEqual([]);
});

it("an attempt that was stopped before its evaluation begins is aborted from the start", async () => {
  const stopping = new AbortController();
  stopping.abort(conflict);
  const { seen, settled, output } = evaluation(stopping);
  await turn();
  expect(seen[0]).toBe("revoked");
  expect(seen).toContain("aborted");
  settled.resolve(undefined);
  await expect(output).rejects.toBe(conflict);
});

const failed = new QuasitError(codes.tool, "Task failed: root");
const late = new QuasitError(codes.timeout, "Task failed: root");
const differs = new ReplayError("sentinel");
const refused = new RecordRefusal(refusalCodes.unreadable, "sentinel");
const conflict = new LibraryError.DBOSWorkflowConflictError("one");
const broken = new Error("the database is broken");

// Typed, since the compiler would name one of these classes for all of them, and which one is its choice.
it.each<[string, Error]>([
  ["its tasks failed in time", failed],
  ["its tasks were out of time", late],
  ["it differs from its journal", differs],
  ["a record is refused", refused],
  ["the run is lost", conflict],
  ["the database fails", broken],
])("an attempt ends with the very error of its evaluation, once all has stopped, when %s", async (_, error) => {
  const { seen, result, settled, output, stop } = evaluation();
  result.reject(error);
  await turn();
  expect(seen).toEqual([]);
  // A call that began before, and that finds the time of the run over as it ends.
  stop(timeOver());
  settled.resolve(undefined);
  await expect(output).rejects.toBe(error);
});

it("the end of the run's time stops no attempt, whose evaluation tells what its root came to", async () => {
  const { seen, result, settled, output, stop } = evaluation();
  stop(timeOver());
  expect(seen).toEqual([]);
  result.resolve({ answer: 1 });
  settled.resolve(undefined);
  await expect(output).resolves.toEqual({ answer: 1 });
});

it("an attempt that is stopped after a call found the time over ends with what stopped it", async () => {
  const { settled, output, stop } = evaluation();
  stop(timeOver());
  stop(conflict);
  settled.resolve(undefined);
  await expect(output).rejects.toBe(conflict);
});

/** The library's next answer to who owns a run is this failure. */
function failOwner(error: Error) {
  const database = DBOSExecutor.globalInstance?.systemDatabase;
  if (!database) {
    throw new Error("The library is not launched");
  }
  const spy = vi.spyOn(database, "getWorkflowOwner").mockRejectedValueOnce(error);
  onTestFinished(() => {
    spy.mockRestore();
  });
}

/** Start a run and answer whether its sources were asked. */
async function startNested(durable: DurableWorker) {
  const id = randomUUID();
  const discover = vi.fn(() => Promise.resolve([]));
  const envelope = { task: "nested", input: { text: "a" }, limits: limitsFor() };
  preparing.set(id, () => Promise.resolve({ ...prepared(durable.database, id, envelope), discover }));
  durable.runs().ready();
  const input = await envelopeOf(id, "nested", {});
  await durable.runs().start({ id, input, timeoutMs: 600_000, attributes: {} });
  return { id, discover };
}

durableTest("an attempt that is not the owner once it has read what is saved begins nothing", async ({ durable }) => {
  failOwner(new LibraryError.DBOSWorkflowConflictError("sentinel"));
  const { id, discover } = await startNested(durable);
  await expect.poll(() => events, { timeout: 10_000 }).toContainEqual(expect.stringContaining("sentinel"));
  expect(discover).not.toHaveBeenCalled();
  expect(await storedSteps(durable.database, id)).toEqual([]);
  await durable.runs().cancel(id);
});

durableTest.for([
  ["of the server's own", new QuasitError(codes.unavailable, "sentinel")],
  ["that the library kept", new SafeFailure(codes.unavailable)],
] as const)(
  "a check of the owner that fails with an error %s is no failure of the task",
  async ([, error], { durable }) => {
    failOwner(error);
    const log = await logged(async () => {
      const { id } = await startNested(durable);
      await expect(durable.runs().result(id)).rejects.toThrow("internal");
    });
    expect(log).toContain('"msg":"run not evaluated"');
    expect(log).toContain('"code":"evaluation_failed"');
    expect(log).not.toContain("sentinel");
  },
);

it.each([
  ["refuseLost", refuseLost],
  ["refuseLostInStep", refuseLostInStep],
])("%s fails outside the run, where the library would let anything pass", async (_, check) => {
  await expect(check("one")).rejects.toMatchObject({ name: "OutsideRunError" });
});
