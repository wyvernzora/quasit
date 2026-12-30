import { randomUUID } from "node:crypto";

import { Error as LibraryError } from "@dbos-inc/dbos-sdk";
import { DBOSExecutor } from "@dbos-inc/dbos-sdk/internal/dbos-executor";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { codes, type JsonObject, limitsFor, QuasitError, ReplayError } from "@quasit/core";

import { settle, type Stop } from "../../../dist/durable/host/attempt.js";
import { runClock } from "../../../dist/durable/host/clock.js";
import { refuseLost, refuseLostInStep } from "../../../dist/durable/library.js";
import { RecordRefusal, refusalCodes } from "../../../dist/durable/refusal.js";
import { SafeFailure } from "../../../dist/durable/safe-failure.js";
import { fakeClock } from "../../support/durable/clock.ts";
import { envelopeOf, preparing } from "../../support/durable/evaluated.ts";
import { storedSteps } from "../../support/durable/recorded.ts";
import { durableTest } from "../../support/durable/test.ts";
import { logged } from "../../support/durable/traces.ts";
import type { DurableWorker } from "../../support/durable/worker.ts";
import { events, prepared } from "../../support/durable/world.ts";

let time: ReturnType<typeof fakeClock>;

beforeEach(() => {
  time = fakeClock();
});

afterEach(() => {
  // However an attempt ends, it leaves no timer.
  expect(time.armed()).toBe(0);
});

/** An evaluation that a test ends by hand in a run with 8 seconds left, and what happened to it in order. */
function evaluation() {
  const seen: string[] = [];
  const result = Promise.withResolvers<JsonObject>();
  const settled = Promise.withResolvers<undefined>();
  const closing = new AbortController();
  let stop: Stop = () => undefined;
  const evaluate = (signal: AbortSignal, given: Stop) => {
    stop = given;
    signal.addEventListener("abort", () => {
      seen.push("aborted");
      result.reject(new QuasitError(codes.cancelled, "Invocation cancelled"));
    });
    return { result: result.promise, settled: settled.promise.then(() => undefined) };
  };
  const revoke = () => {
    seen.push("revoked");
  };
  const limits = { hostMs: 8_000, rootTaskMs: 8_000 };
  const clock = runClock({ claimedAt: 0, capAt: 8_000 }, limits, { ...time, monotonic: () => time.now() });
  const output = settle(evaluate, { closing: closing.signal, revoke, clock });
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

const timeOver = expect.objectContaining({ code: codes.timeout }) as unknown;

it("an attempt is stopped as the run's time ends, and not before", async () => {
  const { seen, settled, output } = evaluation();
  time.advance(7_999);
  expect(seen).toEqual([]);
  time.advance(1);
  expect(seen).toEqual(["revoked", "aborted"]);
  settled.resolve(undefined);
  await expect(output).rejects.toEqual(timeOver);
});

const failed = new QuasitError(codes.tool, "Task failed: root");
const differs = new ReplayError("sentinel");
const refused = new RecordRefusal(refusalCodes.unreadable, "sentinel");
const conflict = new LibraryError.DBOSWorkflowConflictError("one");
const broken = new Error("the database is broken");

// Typed, since the compiler would name one of these classes for all of them, and which one is its choice.
it.each<[string, number, Error | undefined, unknown]>([
  ["a failure of the tasks in time is that", 7_999, failed, failed],
  ["a failure of the tasks at the end is late", 8_000, failed, timeOver],
  ["an answer at the end is late", 8_000, undefined, timeOver],
  ["an evaluation that differs from its journal is told whenever it comes", 8_000, differs, differs],
  ["a record that is refused is told whenever it comes", 8_000, refused, refused],
  ["a loss of the run is told whenever it comes", 8_000, conflict, conflict],
  ["a failure of the database is told whenever it comes", 8_000, broken, broken],
])("%s, though the process is too busy for the timer", async (_, now, error, end) => {
  const { result, settled, output } = evaluation();
  // Unlike an advance, this calls nothing that has come due.
  time.set(now);
  if (error) {
    result.reject(error);
  } else {
    result.resolve({});
  }
  settled.resolve(undefined);
  await expect(output).rejects.toEqual(end);
});

it.each([
  [
    "stopped",
    (given: ReturnType<typeof evaluation>) => {
      given.stop(conflict);
    },
    conflict,
  ],
  [
    "that failed",
    (given: ReturnType<typeof evaluation>) => {
      given.result.reject(failed);
    },
    failed,
  ],
  [
    "that answered",
    (given: ReturnType<typeof evaluation>) => {
      given.result.resolve({});
    },
    timeOver,
  ],
])("an attempt %s in time, all of which stops only after the end, ends as it should", async (_, first, end) => {
  for (const pass of [
    (ms: number) => {
      time.advance(ms);
    },
    (ms: number) => {
      time.set(ms);
    },
  ]) {
    time = fakeClock();
    const given = evaluation();
    first(given);
    await turn();
    pass(8_000);
    given.settled.resolve(undefined);
    await expect(given.output).rejects.toEqual(end);
  }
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
