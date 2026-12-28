import { describe, expect, it } from "vitest";

import { codes, type JsonObject, reportedError, type TestPlan, type ToolSource } from "@quasit/core";

import { failure } from "../support/run-failure.js";
import { callThrough, counted, task, testEngine } from "../support/test-run.js";

const bindings = [
  { alias: "host", target: "store/get" },
  { alias: "conn", target: "api/get" },
  { alias: "child", target: "child" },
];

/** A root that calls the alias its input names, a host tool, a connection tool and a child task. */
function graph() {
  const host = counted("store/get");
  const conn = counted("api/get");
  const source: ToolSource = { name: "api", list: () => Promise.resolve([conn]) };
  const setup = testEngine(
    [task("root", bindings), task("child")],
    { root: callThrough },
    {
      tools: [host],
      sources: [source],
    },
  );
  return { ...setup, host, conn };
}

const targets = { host: "store/get", conn: "api/get", child: "child" } as const;

describe.each(["host", "conn", "child"] as const)("a call of the %s target", alias => {
  const target = targets[alias];
  const args = { key: "k" };

  async function run(test: TestPlan) {
    const setup = graph();
    const { runId, output } = await setup.engine.invoke("root", { alias, args }, { test });
    const [, start] = await setup.starts(runId);
    const executed = alias === "host" ? setup.host.execute : alias === "conn" ? setup.conn.execute : undefined;
    return { output, start, executed, opened: setup.opened };
  }

  it("is pinned by a recorded call with its input", async () => {
    const got = await run({ answers: { [target]: [{ input: args, output: { pinned: 1 } }] } });
    expect(got.output).toEqual({ out: { pinned: 1 } });
    expect(got.start).toMatchObject({ name: target, mode: "pinned", input: { value: args } });
    expect(got.opened).toEqual(["root"]);
    if (got.executed) {
      expect(got.executed).not.toHaveBeenCalled();
    }
  });

  it("is mocked by an answer without input", async () => {
    const got = await run({ answers: { [target]: [{ output: { mocked: 1 } }] } });
    expect(got.output).toEqual({ out: { mocked: 1 } });
    expect(got.start).toMatchObject({ name: target, mode: "mocked" });
    expect(got.opened).toEqual(["root"]);
    if (got.executed) {
      expect(got.executed).not.toHaveBeenCalled();
    }
  });

  it("prefers the recorded call to the fixed answer, and either to live", async () => {
    const answers = { [target]: [{ output: { mocked: 1 } }, { input: args, output: { pinned: 1 } }] };
    const got = await run({ live: [target], answers });
    expect(got.output).toEqual({ out: { pinned: 1 } });
    const fixed = await run({ live: [target], answers: { [target]: [{ output: { mocked: 1 } }] } });
    expect(fixed.output).toEqual({ out: { mocked: 1 } });
    if (fixed.executed) {
      expect(fixed.executed).not.toHaveBeenCalled();
    }
  });
});

it("makes a host or connection call that live names, exactly or by prefix", async () => {
  for (const live of [
    ["store/get", "api/get"],
    ["store/*", "api/*"],
  ]) {
    const { engine, host, conn, starts } = graph();
    const first = await engine.invoke("root", { alias: "host", args: { a: 1 } }, { test: { live } });
    const second = await engine.invoke("root", { alias: "conn", args: { b: 2 } }, { test: { live } });
    expect([first.output, second.output]).toEqual([
      { out: { from: "store/get", args: { a: 1 } } },
      { out: { from: "api/get", args: { b: 2 } } },
    ]);
    expect([host.execute.mock.calls.length, conn.execute.mock.calls.length]).toEqual([1, 1]);
    expect((await starts(first.runId))[1]).toMatchObject({ name: "store/get", mode: "live" });
    expect((await starts(second.runId))[1]).toMatchObject({ name: "api/get", driver: "host", mode: "live" });
  }
});

it("does not take a prefix for a longer name or a name for its prefix", async () => {
  const { engine, host } = graph();
  for (const live of [["store"], ["stor/*"], ["store/ge"], ["store/get/*"]]) {
    const error = await failure(engine.invoke("root", { alias: "host", args: {} }, { test: { live } }));
    expect(error.code).toBe(codes.tool);
  }
  expect(host.execute).not.toHaveBeenCalled();
});

it("refuses an unnamed host or connection call without executing it, and runs a task call", async () => {
  const { engine, host, conn, opened, starts } = graph();
  for (const alias of ["host", "conn"]) {
    const error = await failure(engine.invoke("root", { alias, args: {} }, { test: {} }));
    expect(error.code).toBe(codes.tool);
    const [, start] = await starts(error.runId);
    expect(start).toMatchObject({ mode: "refused" });
  }
  expect([host.execute.mock.calls.length, conn.execute.mock.calls.length]).toEqual([0, 0]);
  const ran = await engine.invoke("root", { alias: "child", args: {} }, { test: {} });
  expect(ran.output).toEqual({ out: { ran: "child" } });
  expect(opened).toEqual(["root", "root", "root", "child"]);
  const [, child] = await starts(ran.runId);
  expect(child).toMatchObject({ name: "child", revision: "r-child" });
  expect(child && "mode" in child).toBe(false);
});

it("falls through a recorded call that does not match and never makes the call live", async () => {
  const { engine, host, starts } = graph();
  const answers = { "store/get": [{ input: { key: "other" }, output: { pinned: 1 } }] };
  const error = await failure(engine.invoke("root", { alias: "host", args: { key: "k" } }, { test: { answers } }));
  expect(error.code).toBe(codes.tool);
  expect((await starts(error.runId))[1]).toMatchObject({ mode: "refused" });
  expect(host.execute).not.toHaveBeenCalled();
  const live = await engine.invoke(
    "root",
    { alias: "host", args: { key: "k" } },
    { test: { answers, live: ["store/get"] } },
  );
  expect(live.output).toEqual({ out: { from: "store/get", args: { key: "k" } } });
});

it("matches a recorded input by JSON equality, after the binding's pins are merged", async () => {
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

it("uses the first of several equal recorded calls every time", async () => {
  const { engine } = graph();
  const answers = {
    "store/get": [
      { input: { key: "k" }, output: { first: 1 } },
      { input: { key: "k" }, output: { second: 1 } },
    ],
  };
  for (let index = 0; index < 3; index++) {
    const { output } = await engine.invoke("root", { alias: "host", args: { key: "k" } }, { test: { answers } });
    expect(output).toEqual({ out: { first: 1 } });
  }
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

it("lets the calling task catch a refused call, which names its target", async () => {
  const host = counted("store/get");
  let caught: unknown;
  const { engine, starts } = testEngine(
    [task("root", [{ alias: "child", target: "child" }]), task("child", [{ alias: "get", target: "store/get" }])],
    {
      root: async ({ call }) => call("child", {}),
      child: async ({ call }) => {
        caught = await call("get", {}).catch((error: unknown) => error);
        return { caught: true };
      },
    },
    { tools: [host] },
  );
  const { runId, output } = await engine.invoke("root", {}, { test: {} });
  expect(output).toEqual({ caught: true });
  expect(caught).toMatchObject({ code: codes.tool, message: expect.stringContaining("store/get") as string });
  expect(reportedError(caught)).toBe("Refused in a test run. Name it in live or give it an answer: store/get");
  expect(host.execute).not.toHaveBeenCalled();
  const refused = (await starts(runId)).find(start => start.name === "store/get");
  expect(refused).toMatchObject({ mode: "refused" });
});

it("applies the rule to the calls of a nested task that runs", async () => {
  const host = counted("store/get");
  const { engine, starts } = testEngine(
    [task("root", [{ alias: "child", target: "child" }]), task("child", [{ alias: "get", target: "store/get" }])],
    { root: async ({ call }) => call("child", {}), child: async ({ call }) => call("get", { key: "k" }) },
    { tools: [host] },
  );
  const answers = { "store/get": [{ input: { key: "k" }, output: { nested: 1 } }] };
  const { runId, output } = await engine.invoke("root", {}, { test: { answers } });
  expect(output).toEqual({ nested: 1 });
  expect((await starts(runId)).map(({ name, mode }) => [name, mode])).toEqual([
    ["root", undefined],
    ["child", undefined],
    ["store/get", "pinned"],
  ]);
  expect(host.execute).not.toHaveBeenCalled();
});

it("refuses a plan with two fixed answers for one target before the run is admitted", async () => {
  const { engine, opened } = graph();
  const answers = { "store/get": [{ output: { a: 1 } }, { output: { b: 1 } }] };
  await expect(engine.start("root", { alias: "host", args: {} }, { test: { answers } })).rejects.toMatchObject({
    code: codes.invalid,
  });
  expect(opened).toEqual([]);
});

it("never consults the plan for the root task", async () => {
  const { engine, opened } = graph();
  const answers = { root: [{ output: { mocked: 1 } }] };
  const { output } = await engine.invoke("root", { alias: "child", args: {} }, { test: { answers } });
  expect(output).toEqual({ out: { ran: "child" } });
  expect(opened).toEqual(["root", "child"]);
});
