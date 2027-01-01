import { expect, it } from "vitest";

import { testEngine } from "../support/served/engine.js";
import { callThrough, counted, task } from "../support/test-run.js";

/** A test run and then a normal run of the same task, which calls a host tool. */
async function both() {
  const host = counted("store/get");
  const setup = testEngine(
    [task("root", [{ alias: "get", target: "store/get" }])],
    { root: callThrough },
    {
      tools: [host],
    },
  );
  const input = { alias: "get", args: { key: "k" } };
  const tested = await setup.engine.invoke("root", input, { test: { live: ["store/get"] } });
  const normal = await setup.engine.invoke("root", input);
  return { ...setup, tested, normal };
}

it("leaves a normal run's record and trace without any new field, also beside a test run", async () => {
  const { store, normal } = await both();
  const trace = await store.read(normal.runId);
  expect(trace && Object.keys(trace).sort()).toEqual(["endedAt", "events", "runId", "startedAt", "status", "task"]);
  expect(trace?.events.map(event => Object.keys(event))).toEqual([
    ["type", "at", "invocationId", "position", "name", "driver", "revision", "input"],
    ["type", "at", "invocationId", "parentId", "position", "name", "driver", "input"],
    ["type", "at", "invocationId", "status", "output"],
    ["type", "at", "invocationId", "status", "output"],
    ["type", "at", "status"],
  ]);
});

it("marks a test run in its header and summary", async () => {
  const { store, tested, normal } = await both();
  const summaries = new Map<string, unknown>();
  for await (const summary of store.list()) {
    summaries.set(summary.runId, summary.test);
  }
  expect([summaries.get(tested.runId), summaries.get(normal.runId)]).toEqual([true, undefined]);
  expect((await store.read(tested.runId))?.test).toBe(true);
});
