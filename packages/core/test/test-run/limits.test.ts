import { expect, it } from "vitest";

import { codes, type JsonObject, reportedError, type TestPlan } from "@quasit/core";

import { evaluating } from "../support/evaluating.js";
import { limited } from "../support/journal-world.js";
import { callThrough, counted, task } from "../support/test-run.js";

const strict = {
  type: "object",
  properties: { key: { type: "string" } },
  required: ["key"],
  additionalProperties: false,
};

const answering = (target: string, output: JsonObject): TestPlan => ({ answers: { [target]: [{ output }] } });

/** A root bound to a host tool and a task, both with the strict schema in and out. */
function strictGraph() {
  const host = counted("store/get", strict, strict);
  const bindings = [
    { alias: "host", target: "store/get" },
    { alias: "child", target: "child" },
  ];
  const revisions = [task("root", bindings), task("child", [], strict, strict)];
  return { host, ...evaluating(revisions, { root: callThrough }, { tools: [host] }) };
}

it.each([
  ["host", "store/get"],
  ["child", "child"],
])("fails an answer for the %s target whose output does not fit, as a real call", async (alias, target) => {
  const { evaluate, host, opened } = strictGraph();
  const input = { alias, args: { key: "k" } };
  const misfit = await evaluate("root", input, answering(target, { wrong: 1 }));
  expect(misfit.ended).toMatchObject({ code: codes.invalid });
  expect(misfit.calls[1]).toMatchObject({
    issue: { body: { name: target, mode: "mocked" } },
    answer: { body: { status: "failed", error: codes.invalid } },
  });
  const fits = await evaluate("root", input, answering(target, { key: "v" }));
  expect(fits.ended).toEqual({ out: { key: "v" } });
  expect(host.execute).not.toHaveBeenCalled();
  expect(opened).toEqual(["root", "root"]);
});

it.each([
  ["host", "store/get"],
  ["child", "child"],
])("fails a call of the %s target whose input does not fit, though answered", async (alias, target) => {
  const { evaluate } = strictGraph();
  const { ended } = await evaluate("root", { alias, args: { other: 1 } }, answering(target, { key: "v" }));
  expect(ended).toMatchObject({ code: codes.invalid });
});

const root = task("root", [{ alias: "get", target: "store/get" }]);

it("counts answered calls against maxToolCalls as live ones", async () => {
  const host = counted("store/get");
  const calls = 3;
  const { evaluate } = evaluating(
    [root],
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
  const live = await evaluate("root", {}, { live: ["store/get"] });
  const mocked = await evaluate("root", {}, answering("store/get", {}));
  expect([live.ended, mocked.ended]).toMatchObject([{ code: codes.limit }, { code: codes.limit }]);
  const statuses = [live, mocked].map(run => run.calls.slice(1).map(({ answer }) => answer?.body.status));
  expect(statuses).toEqual(Array(2).fill(["succeeded", "succeeded", "failed"]));
  expect(host.execute).toHaveBeenCalledTimes(calls - 1);
});

it("charges an answer's output against maxBytes as a real output", async () => {
  const output = { text: "x".repeat(4096) };
  const { evaluate } = evaluating(
    [root],
    // The root drops what the call answered, so only the call's own output can exhaust the budget.
    { root: async ({ call }) => (await call("get", {}), {}) },
    { tools: [counted("store/get")], limits: { maxBytes: 2048 } },
  );
  const { ended, calls } = await evaluate("root", { alias: "get", args: {} }, answering("store/get", output));
  expect(ended).toMatchObject({ code: codes.limit });
  const chargedBytes = Buffer.byteLength(JSON.stringify(output));
  expect(calls[1]?.answer?.body).toMatchObject({ status: "failed", error: codes.limit, chargedBytes });
});

/** A root that catches a refused call of a tool with a name of 3,000 characters, under the byte limit. */
async function refusing(maxBytes: number) {
  const name = "store/" + "x".repeat(3000);
  const caught: unknown[] = [];
  const { evaluate } = evaluating(
    [task("root", [{ alias: "get", target: name }])],
    {
      root: async ({ call }) => {
        await call("get", {}).catch((error: unknown) => caught.push(error));
        return {};
      },
    },
    { tools: [counted(name)], limits: { maxBytes } },
  );
  return { ...(await evaluate("root", {}, {})), caught };
}

it("charges the text a refused call reports, capped, before its target", async () => {
  const { ended, caught, calls } = await refusing(2048);
  expect(ended).toEqual({});
  const text = reportedError(caught[0]) ?? "";
  expect(text).toHaveLength(1024);
  expect(text.startsWith("Refused in a test run. Name it in live or give it an answer: store/xxx")).toBe(true);
  expect(calls[1]?.answer?.body).toMatchObject({ errorText: text, chargedBytes: 1024 });
  expect((await refusing(1000)).ended).toMatchObject({ code: codes.limit });
});

const calling = [task("root", [{ alias: "child", target: "child" }]), limited(task("child"), { maxBytes: 64 })];

it("charges an answered task call by the task's own limits, as when it runs", async () => {
  const { evaluate, opened } = evaluating(calling, { root: callThrough, child: () => Promise.resolve({}) });
  const args = { text: "x".repeat(200) };
  const plans: (TestPlan | undefined)[] = [
    undefined,
    { answers: { child: [{ input: args, output: {} }] } },
    answering("child", {}),
  ];
  for (const test of plans) {
    expect((await evaluate("root", { alias: "child", args }, test)).ended).toMatchObject({ code: codes.limit });
  }
  expect(opened).toEqual(["root", "root", "root"]);
  const small = await evaluate("root", { alias: "child", args: {} }, answering("child", { ok: 1 }));
  expect(small.ended).toEqual({ out: { ok: 1 } });
});

it("charges an answered task's output by the task's own limits", async () => {
  const { evaluate } = evaluating(calling, { root: callThrough });
  const plan = answering("child", { text: "x".repeat(200) });
  const { ended } = await evaluate("root", { alias: "child", args: {} }, plan);
  expect(ended).toMatchObject({ code: codes.limit });
});
