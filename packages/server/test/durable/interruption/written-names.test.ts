import { expect, it } from "vitest";

import { evaluateRun, inMemoryCatalog, type Journal, type JournalStep, limitsFor } from "@quasit/core";

import { unansweredCalls } from "../../../dist/durable/interruption/scan.js";
import { stepNameForm } from "../../../dist/durable/journal/open.js";
import { stepNames } from "../../../dist/durable/step-name.js";
import { builtRing } from "../../support/durable/built-ring.js";
import { taskOf, toolOf } from "../../support/durable/graph.js";
import { driverOf, type Handler } from "../../support/durable/world.js";

const pinned = { alias: "pins", target: "own/live", with: { fixed: 1 } };
const fixing = { type: "object", properties: { fixed: { type: "integer" } } };
const own = ["own/live", "own/mocked", "own/refused"];
const tasks = [
  taskOf("root", [...own, pinned, "answered", "child", "small"]),
  taskOf("answered"),
  taskOf("child", ["own/live"]),
  taskOf("small", [], { limits: { maxBytes: 20 } }),
];
const answers = {
  "own/mocked": [{ input: { n: 1 }, output: { pinned: true } }, { output: { mocked: true } }],
  answered: [{ output: { answered: true } }],
};

/** Every way in which a call is answered or refused, whatever it ends with. */
const root: Handler = async ({ call }) => {
  const calls: [string, object][] = [
    ...([-0, 0].map(zero => ["own_live", { zero }]) as [string, object][]),
    ["own_mocked", { n: 1 }],
    ["own_mocked", {}],
    ["own_refused", {}],
    ["pins", { fixed: 2 }],
    ["answered", {}],
    ["child", {}],
    ["small", { text: "x".repeat(30) }],
    ["own_live", { overLimit: true }],
  ];
  for (const [alias, input] of calls) {
    await call(alias, input as Parameters<typeof call>[1]).catch(() => undefined);
  }
  return {};
};
const child: Handler = ({ call }) => call("own_live", {});

/** What core records of a run, with the name that the server gives each step. */
async function written() {
  const nameOf = stepNames({ keys: builtRing, keyId: "fake", lineage: "run-1", maxBytes: 100_000 });
  const steps: (JournalStep & { name: string })[] = [];
  const journal: Journal = {
    saved: new Map(),
    name: step => nameOf({ epoch: stepNameForm.epoch, ...step }),
    record: async (_position, name, step, write) => {
      steps.push({ ...step, name });
      return { ...(await write(0)), at: 0 };
    },
  };
  const tools = own.map(name =>
    toolOf(name, { readOnly: true, contract: { name, description: name, input: fixing, output: { type: "object" } } }),
  );
  const host = {
    tasks: inMemoryCatalog(tasks),
    drivers: { typescript: driverOf({ root, child }) },
    tools,
    policy: () => true,
    // One for each call but the root's last.
    limits: limitsFor({ maxToolCalls: 10 }),
  };
  await evaluateRun(host, { task: "root", input: {}, test: { live: ["own/live"], answers } }, journal).result;
  return steps;
}

it("the scan reads every name that a run's journal writes, and sees a call without a result after any step", async () => {
  const steps = await written();
  const saved = new Map([[0, stepNameForm.discovery]]);
  const opened: string[] = [];
  for (const [index, { name, path }] of steps.entries()) {
    const position = index + 1;
    saved.set(position, name);
    const isUnanswered = steps[position]?.kind === "result";
    expect(unansweredCalls(saved, stepNameForm)).toEqual(isUnanswered ? { position, path, count: 1 } : undefined);
    if (isUnanswered) {
      opened.push(path);
    }
  }
  expect(opened).toEqual(["0/0", "0/1", "0/2", "0/3", "0/4", "0/5", "0/6", "0/7/0", "0/9"]);
  const refused = steps.filter(({ subject }) => subject.refusal);
  expect(refused.map(({ kind, path }) => `${kind} ${path}`)).toEqual([
    "open 0/8",
    "close 0/8",
    "open 0/9",
    "result 0/9",
  ]);
  expect(steps.filter(({ subject }) => subject.pinConflict)).toHaveLength(2);
  expect(new Set(steps.map(({ name }) => name)).size).toBe(steps.length);
});
