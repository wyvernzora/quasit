import { expect, it } from "vitest";

import { codes, type InvokeOptions } from "@quasit/core";

import { failure } from "../support/run-failure.js";
import { callThrough, counted, task, testEngine } from "../support/test-run.js";

/** A root that calls a counting host tool, which a test run with no plan for it refuses. */
function counting() {
  const host = counted("store/get");
  const setup = testEngine(
    [task("root", [{ alias: "get", target: "store/get" }])],
    { root: callThrough },
    { tools: [host] },
  );
  return { ...setup, host };
}

const call = { alias: "get", args: { key: "k" } };

it.each([
  ["null", null],
  ["false", false],
  ["0", 0],
  ["an empty string", ""],
  ["an array", []],
  ["an unknown member", { skip: true }],
  ["live that is not a list", { live: "store/get" }],
  ["live with a non-string", { live: ["store/get", 1] }],
  ["answers that are a list", { answers: [] }],
  ["answers that are not lists", { answers: { "store/get": { output: {} } } }],
  ["an answer with an unknown member", { answers: { "store/get": [{ output: {}, live: true }] } }],
  ["an answer whose input is not an object", { answers: { "store/get": [{ input: [], output: {} }] } }],
  ["an answer whose output is not an object", { answers: { "store/get": [{ output: [] }] } }],
])("refuses a test of %s before the run is admitted, and calls nothing", async (_, test) => {
  const { engine, host, opened } = counting();
  const options = { test } as unknown as InvokeOptions;
  await expect(engine.start("root", call, options)).rejects.toMatchObject({ code: codes.invalid });
  expect(host.execute).not.toHaveBeenCalled();
  expect(opened).toEqual([]);
});

it("reads a test plan that the options inherit, once", async () => {
  const { engine, host, starts } = counting();
  let reads = 0;
  const options = Object.create({
    get test() {
      reads++;
      return {};
    },
  }) as InvokeOptions;
  const error = await failure(engine.invoke("root", call, options));
  expect(error.code).toBe(codes.tool);
  expect(host.execute).not.toHaveBeenCalled();
  expect(reads).toBe(1);
  expect((await starts(error.runId))[1]).toMatchObject({ name: "store/get", mode: "refused" });
});
