import { inspect } from "node:util";

import { describe, expect, it, vi } from "vitest";

import {
  checkBindings,
  codes,
  type EvaluationHost,
  inMemoryCatalog,
  inMemoryRunStore,
  type Json,
  type JsonObject,
  type QuasitError,
  type TaskCatalog,
  type TaskRevision,
  type TestPlan,
} from "@quasit/core";

import { attempt, ending, hostTool, issuedAt, outline } from "../support/journal.js";
import { buried, objects } from "../support/nested.js";
import { counted, type Handler, task, testEngine } from "../support/test-run.js";

interface Run {
  readonly tasks: TaskCatalog;
  readonly handlers: Readonly<Record<string, Handler>>;
  readonly tools: NonNullable<EvaluationHost["tools"]>;
  readonly input: JsonObject;
  readonly test?: TestPlan;
}

const served = ({ tasks, handlers, tools, input, test }: Run) =>
  testEngine([], handlers, { tasks, tools }).engine.invoke("root", input, test && { test });

const evaluated = ({ tasks, handlers, tools, input, test }: Run) =>
  attempt({ revisions: [], tasks, handlers, tools }, [], { input, ...(test && { test }) }).result;

/** Hands out the tasks themselves, where the in-memory catalog would hand out copies. */
const catalogOf = (...tasks: TaskRevision[]): TaskCatalog => ({
  snapshot: () => Promise.resolve({ tasks: new Map(tasks.map(one => [one.manifest.name, one])) }),
});

const open = { type: "object", properties: { a: {} } };
const lookup = { alias: "tool", target: "t/tool" };
const calling =
  (alias: string, args: JsonObject = {}): Handler =>
  async ({ call }) => {
    await call(alias, args);
    return {};
  };

/** A root that calls a tool, or what `changes` makes of it, and whether the tool ran. */
function setup(changes: Partial<Run> = {}, result: JsonObject = {}) {
  const execute = vi.fn(() => Promise.resolve(result));
  const tool = { ...hostTool("t/tool", execute), contract: { ...hostTool("t/tool", execute).contract, input: open } };
  const root = task("root", [lookup, { alias: "child", target: "child" }]);
  const tasks = catalogOf(root, task("child"));
  return { execute, run: { tasks, handlers: { root: calling("tool") }, tools: [tool], input: {}, ...changes } };
}

const pinned = (value: JsonObject) => task("root", [{ ...lookup, with: value }]);
const answering = (answer: { input?: JsonObject; output: JsonObject }) => ({
  test: { answers: { "t/tool": [answer] } },
});

const recorded = "a test run's recorded input";

/** Each place where a value enters, and whether the tool has run when a value is refused there. */
const entries: [string, (value: JsonObject) => ReturnType<typeof setup>, number][] = [
  ["a run's input", input => setup({ input }), 0],
  ["a call's arguments", value => setup({ handlers: { root: calling("tool", value) } }), 0],
  ["a task call's arguments", value => setup({ handlers: { root: calling("child", value) } }), 0],
  ["a binding's pinned values", value => setup({ tasks: catalogOf(pinned(value)) }), 0],
  ["a tool's result", value => setup({}, value), 1],
  [
    "a nested task's output",
    value => setup({ handlers: { root: calling("child"), child: () => Promise.resolve(value) } }),
    0,
  ],
  ["the root task's output", value => setup({ handlers: { root: () => Promise.resolve(value) } }), 0],
  ["a test run's answer that no call asks for", value => setup({ ...answering({ output: value }), handlers: {} }), 0],
  [recorded, value => setup(answering({ input: value, output: {} })), 0],
];

describe.each([
  ["createEngine", served],
  ["evaluateRun", evaluated],
])("%s", (_, start: (run: Run) => Promise<unknown>) => {
  it.each(entries)("bounds how deeply %s nests", async (name, entry, executions) => {
    const accepted = expect(start(entry(objects(256)).run));
    // No call equals the recorded input, so the test run refuses the one that is made.
    await (name === recorded ? accepted.rejects.toMatchObject({ code: codes.tool }) : accepted.resolves.toBeDefined());
    for (const levels of [257, 100_000]) {
      const { run, execute } = entry(objects(levels));
      const error = await ending(start(run));
      expect(error).toMatchObject({ code: codes.invalid });
      expect(inspect(error, { depth: Infinity })).not.toContain(buried);
      expect(execute).toHaveBeenCalledTimes(executions);
    }
  });
});

const parent = (name: string, child: string) => task(name, [{ alias: child, target: child }]);
const pins: [string, JsonObject][] = [
  ["nested 257 deep", objects(257)],
  ["nested 100000 deep", objects(100_000)],
  ["that cannot be cloned", { a: () => undefined } as unknown as JsonObject],
];

it.each(pins)("refuses pinned values %s on a child and on a grandchild", async (_, value) => {
  const bindings = [{ ...lookup, with: value }];
  for (const tasks of [
    catalogOf(parent("root", "child"), task("child", bindings)),
    catalogOf(parent("root", "child"), parent("child", "leaf"), task("leaf", bindings)),
  ]) {
    const { run } = setup({ tasks, handlers: {} });
    expect(await ending(served(run))).toMatchObject({ code: codes.invalid });
    expect(await ending(evaluated(run))).toMatchObject({ code: codes.invalid });
  }
});

it("refuses a tool's result that holds an array with a hole", async () => {
  for (const sparse of [Array<Json>(1), Object.assign(Array<Json>(1), { extra: 1 })]) {
    const { run } = setup({}, { a: sparse });
    expect(await ending(served(run))).toMatchObject({ code: codes.invalid });
    expect(await ending(evaluated(run))).toMatchObject({ code: codes.invalid });
  }
});

it("refuses a run's input before it asks the catalog", async () => {
  const snapshot = vi.fn(() => Promise.resolve({ tasks: new Map<string, TaskRevision>() }));
  const { run } = setup({ input: objects(257), tasks: { snapshot } });
  await expect(served(run)).rejects.toMatchObject({ code: codes.invalid });
  await expect(evaluated(run)).rejects.toMatchObject({ code: codes.invalid });
  expect(snapshot).not.toHaveBeenCalled();
});

it("tells the task that a call was refused, without any of the value", async () => {
  const caught: unknown[] = [];
  const root: Handler = async ({ call }) => {
    await call("tool", objects(257)).catch((error: unknown) => caught.push(error));
    await call("tool", {}).catch((error: unknown) => caught.push(error));
    return {};
  };
  const { run } = setup({ handlers: { root } }, objects(257));
  await served(run);
  await evaluated(run);
  expect(caught).toMatchObject(Array(4).fill({ code: codes.invalid }));
  expect(inspect(caught, { depth: Infinity })).not.toContain(buried);
});

/** Notes the failure of a call and goes on to another, within a budget that the refused result would exceed. */
const goingOn: Handler = async ({ call }) => {
  const { code } = await call("tool", {}).then(
    () => ({ code: "none" }),
    (error: unknown) => error as QuasitError,
  );
  return { code, then: await call("child", {}) };
};
const limits = { maxBytes: 1000 };

it("charges nothing for a tool's result that it refuses, and records the failure", async () => {
  const { run } = setup({}, objects(257));
  const store = inMemoryRunStore();
  const { engine } = testEngine(
    [],
    { root: goingOn },
    { tasks: run.tasks, tools: run.tools, limits, history: { store } },
  );
  const { runId, output } = await engine.invoke("root", {});
  expect(output).toEqual({ code: codes.invalid, then: { ran: "child" } });
  const events = (await store.read(runId))?.events ?? [];
  expect(events.filter(({ type }) => type === "finished")).toMatchObject([
    { status: "failed", error: codes.invalid },
    { status: "succeeded" },
    { status: "succeeded" },
  ]);
});

it("answers a refused result from the journal without running the tool again", async () => {
  const { run, execute } = setup({}, objects(257));
  const world = { revisions: [], tasks: run.tasks, tools: run.tools, handlers: { root: goingOn }, limits };
  const first = attempt(world);
  const output = await first.result;
  expect(output).toEqual({ code: codes.invalid, then: { ran: "child" } });
  const { records } = first.journal;
  expect(outline(records)[3]).toBe("3 result 0/0 failed");
  expect(JSON.parse(records.find(({ position }) => position === 3)?.body ?? "")).toEqual({
    at: issuedAt,
    status: "failed",
    error: codes.invalid,
    message: "Expected JSON data",
    chargedBytes: 0,
  });
  const again = attempt(
    world,
    records.filter(({ position }) => position <= 3),
  );
  expect(await again.result).toEqual(output);
  expect(execute).toHaveBeenCalledTimes(1);
});

it.each([257, 100_000])("refuses pinned values nested %d deep before the policy sees them", levels => {
  const policy = vi.fn(() => true);
  const tools = [counted("t/tool", open)];
  const drivers = { fake: { versions: [1], open: vi.fn(), close: () => Promise.resolve() } };
  const check = (value: JsonObject) => {
    const tasks = new Map([["root", pinned(value)]]);
    return checkBindings({ tasks, drivers, tools, policy }).get("root");
  };
  const message = "Invalid pinned input: tool";
  expect(check(objects(levels))).toEqual([{ status: "failed", code: codes.invalid, message, pin: true }]);
  expect(policy).not.toHaveBeenCalled();
  expect(check(objects(256))).toMatchObject([{ status: "bound" }]);
});

it.each([257, 100_000])("fails a run whose in-memory catalog pins values nested %d deep", async levels => {
  const { run } = setup({ tasks: inMemoryCatalog([pinned(objects(levels))]) });
  await expect(served(run)).rejects.toMatchObject({ code: codes.invalid });
  await expect(evaluated(run)).rejects.toMatchObject({ code: codes.invalid });
});
