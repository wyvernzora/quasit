import { expect, it } from "vitest";

import { codes, reportedError, type TestPlan } from "@quasit/core";

import { failure } from "../support/run-failure.js";
import { callThrough, counted, task, testEngine } from "../support/test-run.js";

const strict = {
  type: "object",
  properties: { key: { type: "string" } },
  required: ["key"],
  additionalProperties: false,
};

/** A root bound to a host tool and a task, both with the strict schema in and out. */
function strictGraph() {
  const host = counted("store/get", strict, strict);
  const bindings = [
    { alias: "host", target: "store/get" },
    { alias: "child", target: "child" },
  ];
  return {
    host,
    ...testEngine(
      [task("root", bindings), task("child", [], strict, strict)],
      { root: callThrough },
      { tools: [host] },
    ),
  };
}

it.each(["host", "child"])(
  "fails an answer for the %s target whose output does not fit, as a real call",
  async alias => {
    const target = alias === "host" ? "store/get" : "child";
    const { engine, host, opened } = strictGraph();
    const test: TestPlan = { answers: { [target]: [{ output: { wrong: 1 } }] } };
    const answered = await failure(engine.invoke("root", { alias, args: { key: "k" } }, { test }));
    expect(answered.code).toBe(codes.invalid);
    const fits = await engine.invoke(
      "root",
      { alias, args: { key: "k" } },
      { test: { answers: { [target]: [{ output: { key: "v" } }] } } },
    );
    expect(fits.output).toEqual({ out: { key: "v" } });
    expect(host.execute).not.toHaveBeenCalled();
    expect(opened).toEqual(["root", "root"]);
  },
);

it.each(["host", "child"])("fails a call of the %s target whose input does not fit, though answered", async alias => {
  const target = alias === "host" ? "store/get" : "child";
  const { engine } = strictGraph();
  const test: TestPlan = { answers: { [target]: [{ output: { key: "v" } }] } };
  const error = await failure(engine.invoke("root", { alias, args: { other: 1 } }, { test }));
  expect(error.code).toBe(codes.invalid);
});

it("counts answered calls against maxToolCalls as live ones", async () => {
  const host = counted("store/get");
  const calls = 3;
  const { engine } = testEngine(
    [task("root", [{ alias: "get", target: "store/get" }])],
    {
      root: async ({ call }) => {
        for (let index = 0; index < calls; index++) {
          await call("get", {});
        }
        return {};
      },
    },
    { tools: [host], limits: { maxToolCalls: calls - 1 } },
  );
  const live = await failure(engine.invoke("root", {}, { test: { live: ["store/get"] } }));
  const mocked = await failure(engine.invoke("root", {}, { test: { answers: { "store/get": [{ output: {} }] } } }));
  expect([live.code, mocked.code]).toEqual([codes.limit, codes.limit]);
  expect(host.execute).toHaveBeenCalledTimes(calls - 1);
});

it("charges an answer's output against maxBytes as a real output", async () => {
  const host = counted("store/get");
  const output = { text: "x".repeat(4096) };
  const { engine } = testEngine(
    [task("root", [{ alias: "get", target: "store/get" }])],
    // The root drops what the call answered, so only the call's own output can exhaust the budget.
    { root: async ({ call }) => (await call("get", {}), {}) },
    {
      tools: [host],
      limits: { maxBytes: 2048 },
    },
  );
  const error = await failure(
    engine.invoke("root", { alias: "get", args: {} }, { test: { answers: { "store/get": [{ output }] } } }),
  );
  expect(error.code).toBe(codes.limit);
});

/** A root that catches a refused call of a tool with a name of 3,000 characters, under the byte limit. */
function refusing(maxBytes: number) {
  const name = "store/" + "x".repeat(3000);
  const caught: unknown[] = [];
  const { engine } = testEngine(
    [task("root", [{ alias: "get", target: name }])],
    {
      root: async ({ call }) => {
        await call("get", {}).catch((error: unknown) => caught.push(error));
        return {};
      },
    },
    { tools: [counted(name)], limits: { maxBytes } },
  );
  return { run: () => engine.invoke("root", {}, { test: {} }), caught };
}

it("charges the text a refused call reports, capped, before its target", async () => {
  const { run, caught } = refusing(2048);
  await expect(run()).resolves.toMatchObject({ output: {} });
  const text = reportedError(caught[0]) ?? "";
  expect(text).toHaveLength(1024);
  expect(text.startsWith("Refused in a test run. Name it in live or give it an answer: store/xxx")).toBe(true);
  const error = await failure(refusing(1000).run());
  expect(error.code).toBe(codes.limit);
});

it("charges an answered task call by the task's own limits, as when it runs", async () => {
  const child = task("child");
  const limited = { ...child, manifest: { ...child.manifest, limits: { maxBytes: 64 } } };
  const { engine, opened } = testEngine(
    [task("root", [{ alias: "child", target: "child" }]), limited],
    { root: callThrough, child: () => Promise.resolve({}) },
    {},
  );
  const args = { text: "x".repeat(200) };
  const plans: (TestPlan | undefined)[] = [
    undefined,
    { answers: { child: [{ input: args, output: {} }] } },
    { answers: { child: [{ output: {} }] } },
  ];
  for (const test of plans) {
    const error = await failure(engine.invoke("root", { alias: "child", args }, test && { test }));
    expect(error.code).toBe(codes.limit);
  }
  expect(opened).toEqual(["root", "root", "root"]);
  const small = await engine.invoke(
    "root",
    { alias: "child", args: {} },
    { test: { answers: { child: [{ output: { ok: 1 } }] } } },
  );
  expect(small.output).toEqual({ out: { ok: 1 } });
});

it("charges an answered task's output by the task's own limits", async () => {
  const child = task("child");
  const limited = { ...child, manifest: { ...child.manifest, limits: { maxBytes: 64 } } };
  const { engine } = testEngine(
    [task("root", [{ alias: "child", target: "child" }]), limited],
    { root: callThrough },
    {},
  );
  const output = { text: "x".repeat(200) };
  const error = await failure(
    engine.invoke("root", { alias: "child", args: {} }, { test: { answers: { child: [{ output }] } } }),
  );
  expect(error.code).toBe(codes.limit);
});
