import { expect, it } from "vitest";

import { inMemoryRunStore, type ToolSource } from "@quasit/core";

import { readOnlyCallsContract } from "../../../../test/contracts/read-only-calls.js";
import { callThrough, counted, task, testEngine } from "../support/test-run.js";

readOnlyCallsContract(() => inMemoryRunStore());

/** A root that calls `api/get` through the alias `get`, over a source that lists it as read-only or fails. */
function listing(away: boolean) {
  const conn = { ...counted("api/get"), readOnly: true as const };
  const list = () => (away ? Promise.reject(new Error("connection refused")) : Promise.resolve([conn]));
  const source: ToolSource = { name: "api", list };
  const root = task("root", [{ alias: "get", target: "api/get" }]);
  const fixture = testEngine([root], { root: callThrough }, { sources: [source] });
  return { ...fixture, conn };
}

it.each([
  ["pinned", { "api/get": [{ input: { id: 1 }, output: { got: 1 } }] }],
  ["mocked", { "api/get": [{ output: { got: 1 } }] }],
])("marks a %s test call of a listed read-only tool readOnly, though the tool never ran", async (mode, answers) => {
  const { engine, starts, conn } = listing(false);
  const { runId } = await engine.invoke("root", { alias: "get", args: { id: 1 } }, { test: { answers } });
  const [, call] = await starts(runId);
  expect(call).toMatchObject({ name: "api/get", mode, readOnly: true });
  expect(conn.execute).not.toHaveBeenCalled();
});

it("leaves readOnly off a test call of a tool its source could not list", async () => {
  const { engine, starts } = listing(true);
  const answers = { "api/get": [{ input: { id: 1 }, output: { got: 1 } }] };
  const { runId } = await engine.invoke("root", { alias: "get", args: { id: 1 } }, { test: { answers } });
  const [, call] = await starts(runId);
  expect(call).toMatchObject({ name: "api/get", mode: "pinned", unlisted: true });
  expect(call && Object.hasOwn(call, "readOnly")).toBe(false);
});
