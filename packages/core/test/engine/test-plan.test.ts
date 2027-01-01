import { expect, it } from "vitest";

import { codes, type InvokeOptions, type JsonObject } from "@quasit/core";

import { failure } from "../support/served/failure.js";
import { testEngine } from "../support/served/engine.js";
import { callThrough, counted, task } from "../support/test-run.js";

/** A root that calls a counting host tool. */
function graph() {
  const host = counted("store/get");
  const root = task("root", [{ alias: "host", target: "store/get" }]);
  return { ...testEngine([root], { root: callThrough }, { tools: [host] }), host };
}

it("reads a test plan that the options inherit, once", async () => {
  const { engine, host, starts } = graph();
  let reads = 0;
  const options = Object.create({
    get test() {
      reads++;
      return {};
    },
  }) as InvokeOptions;
  const error = await failure(engine.invoke("root", { alias: "host", args: { key: "k" } }, options));
  expect(error.code).toBe(codes.tool);
  expect(host.execute).not.toHaveBeenCalled();
  expect(reads).toBe(1);
  expect((await starts(error.runId))[1]).toMatchObject({ name: "store/get", mode: "refused" });
});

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
  const { engine, host, opened } = graph();
  const options = { test } as unknown as InvokeOptions;
  await expect(engine.start("root", { alias: "host", args: {} }, options)).rejects.toMatchObject({
    code: codes.invalid,
  });
  expect(host.execute).not.toHaveBeenCalled();
  expect(opened).toEqual([]);
});

it("refuses a plan with two fixed answers for one target before the run is admitted", async () => {
  const { engine, opened } = graph();
  const answers = { "store/get": [{ output: { a: 1 } }, { output: { b: 1 } }] };
  await expect(engine.start("root", { alias: "host", args: {} }, { test: { answers } })).rejects.toMatchObject({
    code: codes.invalid,
  });
  expect(opened).toEqual([]);
});

it("matches a recorded input by JSON equality, whatever the order of its keys, after the binding's pins are merged", async () => {
  const pinned = [{ alias: "get", target: "store/get", with: { namespace: "n" } }];
  const schema = {
    type: "object",
    properties: { namespace: { type: "string" }, key: {}, nested: {}, n: {} },
    required: ["namespace"],
  };
  const host = counted("store/get", schema);
  const { engine } = testEngine([task("root", pinned)], { root: callThrough }, { tools: [host] });
  const recorded = { namespace: "n", key: "k", nested: { x: [1, { y: 2 }], z: null }, n: 0 };
  const answers = { "store/get": [{ input: recorded, output: { pinned: 1 } }] };
  const run = (args: JsonObject) => engine.invoke("root", { alias: "get", args }, { test: { answers } });
  const reordered = { n: -0, nested: { z: null, x: [1, { y: 2 }] }, key: "k" };
  await expect(run(reordered)).resolves.toMatchObject({ output: { out: { pinned: 1 } } });
  await expect(
    run(JSON.parse('{"key":"k","nested":{"x":[1.0,{"y":2e0}],"z":null},"n":0}') as JsonObject),
  ).resolves.toMatchObject({ output: { out: { pinned: 1 } } });
  for (const different of [
    { ...reordered, nested: { z: null, x: [{ y: 2 }, 1] } },
    { ...reordered, nested: { x: [1, { y: 2 }] } },
    { ...reordered, nested: { x: [1, { y: 2 }], z: null, extra: 1 } },
    { ...reordered, n: "0" },
    { ...reordered, key: "k", n: 0, nested: { x: [1, { y: "2" }], z: null } },
  ]) {
    await expect(failure(run(different))).resolves.toMatchObject({ code: codes.tool });
  }
  expect(host.execute).not.toHaveBeenCalled();
});

it("uses the first recorded call equal to the input, whatever the order of its keys, and skips those that differ", async () => {
  const { engine } = graph();
  const input = (inner: JsonObject) => ({ key: "k", inner });
  const answers = {
    "store/get": [
      { input: input({ list: [1, null], none: null }), output: { missing: 1 } },
      { input: input({ list: {} }), output: { object: 1 } },
      { input: input({ list: [[1], { a: null }] }), output: { nested: 1 } },
      { input: { inner: { list: [-0, { b: 1, a: [2] }] }, key: "k" }, output: { first: 1 } },
      { input: input({ list: [0, { a: [2], b: 1 }] }), output: { second: 1 } },
    ],
  };
  const run = async (inner: JsonObject) =>
    (await engine.invoke("root", { alias: "host", args: input(inner) }, { test: { answers } })).output;
  for (let index = 0; index < 2; index++) {
    await expect(run({ list: [0, { a: [2], b: 1 }] })).resolves.toEqual({ out: { first: 1 } });
  }
  await expect(run({ list: [[1], { a: null }] })).resolves.toEqual({ out: { nested: 1 } });
  for (const inner of [{ list: [1, null] }, { list: [] }]) {
    await expect(run(inner)).rejects.toMatchObject({ code: codes.tool });
  }
});
