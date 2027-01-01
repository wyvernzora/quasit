import { expect, it } from "vitest";

import { type Answer, codes, type JsonObject, reportedError } from "@quasit/core";

import { evaluating } from "../support/evaluating.js";
import { callThrough, counted, task } from "../support/test-run.js";

const bindings = [
  { alias: "host", target: "store/get" },
  { alias: "child", target: "child" },
];

/** A root that calls the alias its input names, a host tool or a child task. */
function graph() {
  const host = counted("store/get");
  const revisions = [task("root", bindings), task("child")];
  return { ...evaluating(revisions, { root: callThrough }, { tools: [host] }), host };
}

it.each([
  ["host", "store/get"],
  ["child", "child"],
])(
  "answers a call of the %s target by a recorded call, or else the fixed answer, before live",
  async (alias, target) => {
    const { evaluate, opened, host } = graph();
    const args = { key: "k" };
    const fixed = { output: { mocked: 1 } };
    const plan = (...answers: Answer[]) => ({ live: [target], answers: { [target]: answers } });
    const pinned = await evaluate("root", { alias, args }, plan(fixed, { input: args, output: { pinned: 1 } }));
    expect(pinned.ended).toEqual({ out: { pinned: 1 } });
    expect(pinned.calls[1]?.issue.body).toMatchObject({ name: target, mode: "pinned", input: args });
    // It is answered as a tool is, also if it is a task, which has no close then.
    expect(pinned.calls[1]?.answer).toMatchObject({ step: { kind: "result" }, body: { output: { pinned: 1 } } });
    const mocked = await evaluate("root", { alias, args }, plan(fixed));
    expect(mocked.ended).toEqual({ out: { mocked: 1 } });
    expect(mocked.calls[1]?.issue.body).toMatchObject({ name: target, mode: "mocked" });
    expect(opened).toEqual(["root", "root"]);
    expect(host.execute).not.toHaveBeenCalled();
  },
);

it("makes a host call only if live has its name or a prefix of whole segments, and no recorded call matches", async () => {
  const { evaluate, host } = graph();
  const input = { alias: "host", args: { key: "k" } };
  const answers = { "store/get": [{ input: { key: "other" }, output: { pinned: 1 } }] };
  for (const live of [[], ["store"], ["stor/*"], ["store/ge"], ["store/get/*"]]) {
    const { ended, calls } = await evaluate("root", input, { live, answers });
    expect(ended).toMatchObject({ code: codes.tool });
    expect(calls[1]).toMatchObject({
      issue: { body: { mode: "refused" } },
      answer: { body: { status: "failed", error: codes.tool } },
    });
  }
  expect(host.execute).not.toHaveBeenCalled();
  for (const live of [["store/get"], ["store/*"]]) {
    const { ended, calls } = await evaluate("root", input, { live, answers });
    expect(ended).toEqual({ out: { from: "store/get", args: input.args } });
    expect(calls[1]?.issue.body).toMatchObject({ name: "store/get", driver: "host", mode: "live" });
  }
  expect(host.execute).toHaveBeenCalledTimes(2);
});

it("runs a task that the plan does not name", async () => {
  const { evaluate, opened } = graph();
  const { ended, calls } = await evaluate("root", { alias: "child", args: {} }, {});
  expect(ended).toEqual({ out: { ran: "child" } });
  expect(opened).toEqual(["root", "child"]);
  expect(calls[1]?.issue.body).toMatchObject({ name: "child", revision: "r-child" });
  expect(calls[1]?.issue.body).not.toHaveProperty("mode");
});

it("uses the first recorded call equal to the input, and skips those that differ", async () => {
  const { evaluate } = graph();
  const input = (inner: JsonObject) => ({ key: "k", inner });
  const answers = {
    "store/get": [
      { input: input({ list: [1, null], none: null }), output: { missing: 1 } },
      { input: input({ list: {} }), output: { object: 1 } },
      { input: input({ list: [[1], { a: null }] }), output: { nested: 1 } },
      { input: { inner: { list: [0, { a: [2], b: 1 }] }, key: "k" }, output: { reordered: 1 } },
      { input: input({ list: [0, { a: [2], b: 1 }] }), output: { first: 1 } },
      { input: input({ list: [0, { a: [2], b: 1 }] }), output: { second: 1 } },
    ],
  };
  const run = async (inner: JsonObject) =>
    (await evaluate("root", { alias: "host", args: input(inner) }, { answers })).ended;
  for (let index = 0; index < 2; index++) {
    expect(await run({ list: [0, { a: [2], b: 1 }] })).toEqual({ out: { first: 1 } });
  }
  expect(await run({ list: [[1], { a: null }] })).toEqual({ out: { nested: 1 } });
  for (const inner of [{ list: [1, null] }, { list: [] }]) {
    expect(await run(inner)).toMatchObject({ code: codes.tool });
  }
});

const nesting = [
  task("root", [{ alias: "child", target: "child" }]),
  task("child", [{ alias: "get", target: "store/get" }]),
];

it("lets the calling task catch a refused call, which names its target", async () => {
  const host = counted("store/get");
  let caught: unknown;
  const { evaluate } = evaluating(
    nesting,
    {
      root: ({ call }) => call("child", {}),
      child: async ({ call }) => {
        caught = await call("get", {}).catch((error: unknown) => error);
        return { caught: true };
      },
    },
    { tools: [host] },
  );
  const { ended, calls } = await evaluate("root", {}, {});
  expect(ended).toEqual({ caught: true });
  expect(caught).toMatchObject({ code: codes.tool, message: expect.stringContaining("store/get") as string });
  expect(reportedError(caught)).toBe("Refused in a test run. Name it in live or give it an answer: store/get");
  expect(host.execute).not.toHaveBeenCalled();
  expect(calls[2]?.issue.body).toMatchObject({ name: "store/get", mode: "refused" });
});

it("applies the rule to the calls of a nested task that runs", async () => {
  const host = counted("store/get");
  const { evaluate } = evaluating(
    nesting,
    { root: ({ call }) => call("child", {}), child: ({ call }) => call("get", { key: "k" }) },
    { tools: [host] },
  );
  const answers = { "store/get": [{ input: { key: "k" }, output: { nested: 1 } }] };
  const { ended, calls } = await evaluate("root", {}, { answers });
  expect(ended).toEqual({ nested: 1 });
  expect(calls.map(({ issue: { body } }) => [body.name, body.mode])).toEqual([
    ["root", undefined],
    ["child", undefined],
    ["store/get", "pinned"],
  ]);
  expect(host.execute).not.toHaveBeenCalled();
});

it("refuses a plan with two fixed answers for one target before anything is recorded", async () => {
  const { evaluate, opened } = graph();
  const answers = { "store/get": [{ output: { a: 1 } }, { output: { b: 1 } }] };
  const { ended, records } = await evaluate("root", { alias: "host", args: {} }, { answers });
  expect(ended).toMatchObject({ code: codes.invalid });
  expect(records).toEqual([]);
  expect(opened).toEqual([]);
});

it("never consults the plan for the root task", async () => {
  const { evaluate, opened } = graph();
  const answers = { root: [{ output: { mocked: 1 } }] };
  const { ended } = await evaluate("root", { alias: "child", args: {} }, { answers });
  expect(ended).toEqual({ out: { ran: "child" } });
  expect(opened).toEqual(["root", "child"]);
});
