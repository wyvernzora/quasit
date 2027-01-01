import { expect, it, vi } from "vitest";

import {
  codes,
  type EvaluatedRun,
  QuasitError,
  type TaskDriver,
  type TaskRevision,
  type Execution,
  type Invocation,
  type JsonObject,
} from "@quasit/core";

import { attempt, ending, outline, type World } from "../support/journal.js";
import { doubled } from "../support/nested.js";
import { callOf, positionsWith } from "../support/recording/observations.js";

const schema = {
  type: "object",
  properties: { count: { type: "integer" } },
  required: ["count"],
  additionalProperties: false,
};
const loose = { type: "object" };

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

/** Evaluate the counter with this driver, to the end of all of it. */
async function evaluate(driver: TaskDriver, host: Partial<World> = {}, run: Partial<EvaluatedRun> = {}) {
  const world = { revisions: [task()], handlers: {}, drivers: { fake: driver }, ...host };
  const { result, settled, journal } = attempt(world, [], { task: "counter", input: { count: 1 }, ...run });
  const ended = await ending(result);
  await settled;
  return { ended, records: journal.records };
}

/** The counter with `changes` in its manifest. */
const altered = (changes: Partial<TaskRevision["manifest"]>): TaskRevision => ({
  ...task(),
  manifest: { ...task().manifest, ...changes },
});

it("pins the requested task and input before yielding to the host", async () => {
  const driver = fake();
  const revisions = [task()];
  const input = { count: 1 };
  const first = evaluate(driver, { revisions }, { input });
  revisions[0] = task("v2");
  input.count = 2;
  const second = evaluate(driver, { revisions }, { input });
  expect([(await first).ended, (await second).ended]).toEqual([{ count: 1 }, { count: 2 }]);
  expect(driver.open.mock.calls.map(([artifact]) => artifact.payload.revision)).toEqual(["v1", "v2"]);
  const issues = [await first, await second].map(({ records }) => callOf(records, "counter").issue?.body);
  expect(issues).toMatchObject([
    { revision: "v1", input: { count: 1 } },
    { revision: "v2", input: { count: 2 } },
  ]);
});

it("rejects missing tasks, invalid contracts, inputs and incompatible artifacts before opening", async () => {
  const driver = fake();
  const unknown = await evaluate(driver, {}, { task: "unknown" });
  expect(unknown).toMatchObject({ ended: { code: codes.unavailable }, records: [] });
  for (const input of [{ count: "1" }, {}, { count: 2, extra: true }]) {
    const { ended, records } = await evaluate(driver, {}, { input });
    expect(ended).toMatchObject({ code: codes.invalid });
    expect(outline(records)).toEqual(["0 open 0", "1 close 0 failed"]);
  }
  expect(await evaluate(driver, {}, { input: { count: Infinity } })).toMatchObject({
    ended: { code: codes.invalid },
    records: [],
  });
  const revisions: [TaskRevision, QuasitError["code"]][] = [
    [{ ...task(), artifact: { version: 2, payload: {} } }, codes.unavailable],
    [altered({ driver: "constructor" }), codes.unavailable],
    [altered({ output: { type: "string" } }), codes.invalid],
  ];
  for (const [revision, code] of revisions) {
    expect((await evaluate(driver, { revisions: [revision] })).ended).toMatchObject({ code });
  }
  expect(driver.open).not.toHaveBeenCalled();
});

it("isolates diagnostics and preserves a validated result when disposal fails", async () => {
  const value = { count: 3 };
  const driver = fake(() => Promise.resolve(value));
  const cleanup = new Error("disposal failed");
  driver.dispose.mockImplementation(() => {
    value.count = 4;
    throw cleanup;
  });
  const onCleanupError = vi.fn(() => Promise.reject(new Error("observer failed")));
  const { ended, records } = await evaluate(driver, { onCleanupError });
  expect(ended).toEqual({ count: 3 });
  expect(callOf(records, "counter").answer?.body).toMatchObject({ status: "succeeded", output: { count: 3 } });
  expect(driver.dispose).toHaveBeenCalledTimes(1);
  expect(onCleanupError).toHaveBeenCalledExactlyOnceWith(cleanup);
});

it("never substitutes progress for an invalid result nor records any, and revokes the handle", async () => {
  let handle: Invocation | undefined;
  const driver = fake();
  driver.open.mockImplementation((_artifact, _contract, invocation) => {
    handle = invocation;
    invocation.emit({ type: "progress", text: '{"count":1}' });
    return Promise.resolve({ run: () => Promise.resolve({ count: "1" }), dispose: driver.dispose });
  });
  const { ended, records } = await evaluate(driver, {}, { input: { count: 7 } });
  expect(ended).toMatchObject({ code: codes.invalid });
  expect(() => {
    handle?.emit({ type: "progress", text: "late" });
  }).not.toThrow();
  expect(handle?.signal.aborted).toBe(true);
  expect(driver.dispose).toHaveBeenCalledTimes(1);
  expect(outline(records)).toEqual(["0 open 0", "1 enter 0", "2 close 0 failed"]);
  expect(positionsWith(records, "progress")).toEqual([]);
  expect(positionsWith(records, '"count":1')).toEqual([]);
});

it("keeps typed open and execution failures and disposes only successfully opened executions", async () => {
  const failure = new QuasitError(codes.busy, "capacity");
  const driver = fake(() => Promise.reject(failure));
  driver.open.mockRejectedValueOnce(new Error("plugin failed"));
  driver.dispose.mockRejectedValueOnce(new Error("cleanup failed"));
  const unopened = await evaluate(driver);
  expect(unopened.ended).toMatchObject({ code: codes.internal });
  expect(driver.dispose).not.toHaveBeenCalled();
  const opened = await evaluate(driver);
  expect(opened.ended).toMatchObject({ code: failure.code });
  expect(driver.dispose).toHaveBeenCalledTimes(1);
  const answers = [unopened, opened].map(({ records }) => callOf(records, "counter").answer?.body);
  expect(answers).toMatchObject([codes.internal, failure.code].map(error => ({ status: "failed", error })));
  expect(positionsWith([...unopened.records, ...opened.records], "plugin failed")).toEqual([]);
});

it("closes no driver, so another evaluation can go on with it", async () => {
  const driver = fake();
  await evaluate(driver);
  expect((await evaluate(driver, {}, { input: { count: 2 } })).ended).toEqual({ count: 2 });
  expect(driver.close).not.toHaveBeenCalled();
});

it("disposes a late open after cancellation without entering the task", async () => {
  const driver = fake();
  const controller = new AbortController();
  const run = vi.fn((input: JsonObject) => Promise.resolve(input));
  driver.open.mockImplementation(() => {
    controller.abort();
    return Promise.resolve({ run, dispose: driver.dispose });
  });
  const { ended, records } = await evaluate(driver, {}, { signal: controller.signal });
  expect(ended).toMatchObject({ code: codes.cancelled });
  expect(outline(records)).toEqual(["0 open 0", "1 enter 0"]);
  expect(run).not.toHaveBeenCalled();
  expect(driver.dispose).toHaveBeenCalledTimes(1);
});

it("rejects non-JSON payloads even inside fields that a schema leaves unconstrained", async () => {
  const driver = fake();
  const cyclic: JsonObject = {};
  cyclic.self = cyclic;
  for (const input of [cyclic, { nested: [Number.NaN] }]) {
    const { ended, records } = await evaluate(driver, { revisions: [altered({ input: loose })] }, { input });
    expect(ended).toMatchObject({ code: codes.invalid });
    expect(records).toEqual([]);
  }
  expect(driver.open).not.toHaveBeenCalled();
});

it("rejects named array properties on either side of the driver boundary", async () => {
  const items = Object.assign([1], { extra: new Date() });
  const driver = fake(() => Promise.resolve({ items }));
  const revisions = [altered({ input: loose, output: loose })];
  const cyclic = [1];
  Object.assign(cyclic, { hidden: cyclic });
  const refused = await evaluate(driver, { revisions }, { input: { items: cyclic } });
  expect(refused.ended).toMatchObject({ code: codes.invalid });
  expect(driver.open).not.toHaveBeenCalled();
  const returned = await evaluate(driver, { revisions }, { input: { items: [1] } });
  expect(returned.ended).toMatchObject({ code: codes.invalid });
  expect(driver.dispose).toHaveBeenCalledTimes(1);
});

it("accepts shared JSON subtrees without treating repeated references as cycles", async () => {
  const driver = fake(() => Promise.resolve({ count: 1 }));
  const host = { revisions: [altered({ input: loose })], limits: { maxBytes: 32 * 1024 * 1024 } };
  const { ended } = await evaluate(driver, host, { input: doubled(20) });
  expect(ended).toEqual({ count: 1 });
});
