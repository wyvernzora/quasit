import { expect, test } from "vitest";

import type { RunCall, ToldRun } from "@quasit/api/internal";

import { madeCase } from "../../src/cases/made.js";
import type { GivenAnswers } from "../../src/task/test-panel/run.js";
import { targetOf } from "../support/task-code.js";
import { calledAs, toldRun } from "../support/told-runs.js";

const call = (path: string, name: string, driver: string, given: Partial<RunCall> = {}) =>
  calledAs(path, { ...{ name, driver, input: { a: 1 }, output: { b: 2 } }, ...given });

const tasks = ["top", "ran", "leaf", "rank"].map(name => ({ taskId: "id of " + name, versionId: "v", name }));
const testOf = (children: RunCall[], given: Partial<RunCall> = {}, told: Partial<ToldRun> = {}) =>
  toldRun(
    {},
    {
      tree: {
        calls: [call("0", "top", "typescript", { ...{ input: { n: -0 }, output: { n: -0 }, children }, ...given })],
      },
      selection: { state: "proven", snapshotId: "s1", rootTaskId: "id of top", tasks },
      ...told,
    },
  );

const target = { kind: "task", id: "id of leaf" } as const;
const mock = { kind: "mock", target, output: { b: 2 } } as const;
const pinned = { kind: "recorded", target, input: { a: -0 }, output: { b: 2 } } as const;

const text = (value: object) => JSON.stringify(value, null, 2);
const of = (name: string) => ({ name, target: targetOf(name) });

test("a case answers what the test called, but for the tasks that ran, whose own calls it answers", () => {
  const children = [
    call("0/1", "ran", "typescript", {
      children: [call("0/1/1", "kv/get", "host"), call("0/1/2", "leaf", "typescript")],
    }),
    call("0/2", "rank", "inference", { children: [call("0/2/1", "kv/get", "host", { input: { of: "the model" } })] }),
    call("0/3", "kv/get", "host"),
    call("0/4", "kv/get", "host", { input: { a: -0 }, output: { b: -0 } }),
  ];
  expect(madeCase(testOf(children), [mock])).toEqual({
    ...{ inputText: '{\n  "n": -0\n}', expectedOutputText: '{\n  "n": -0\n}' },
    answers: [
      { inputText: text({ a: 1 }), outputText: text({ b: 2 }), ...of("kv/get") },
      { inputText: text({ a: 1 }), outputText: text({ b: 2 }), ...of("leaf") },
      { inputText: text({ a: 1 }), outputText: text({ b: 2 }), ...of("rank") },
      { inputText: '{\n  "a": -0\n}', outputText: '{\n  "b": -0\n}', ...of("kv/get") },
    ],
  });
});

test("a task that was pinned to another input ran, so the case does not answer for it", () => {
  const ran = madeCase(testOf([call("0/1", "leaf", "typescript", { input: { a: 0 } })]), [pinned]);
  expect(ran).toMatchObject({ answers: [] });
  const answered = madeCase(testOf([call("0/1", "leaf", "typescript", { input: { a: -0 } })]), [pinned]);
  expect(answered).toMatchObject({ answers: [{ target }] });
});

test("a task that ran and failed without calls of its own needs no answer, as it fails again", () => {
  const caught = call("0/1", "ran", "typescript", { status: "failed" });
  expect(madeCase(testOf([caught]), [])).toMatchObject({ answers: [] });
});

const withheld = undefined as never;
const leaf = (path: string, a?: number) =>
  call(path, "leaf", "typescript", { input: a === undefined ? withheld : { a } });
const tool = (given: Partial<RunCall>, path = "0/1") => call(path, "kv/get", "host", given);

test.each<[string, ToldRun, string, GivenAnswers?]>([
  [
    "a task was answered once and ran once",
    testOf([leaf("0/1", -0), call("0/2", "ran", "typescript", { children: [leaf("0/2/1", 1)] })]),
    "leaf both ran and was answered",
    [pinned],
  ],
  ["what an answered task was asked is withheld", testOf([leaf("0/1")]), "what leaf answered is not told", [pinned]],
  [
    "a tool failed below a task that ran and failed",
    testOf([call("0/1", "ran", "typescript", { status: "failed", children: [tool({ status: "failed" }, "0/1/1")] })]),
    "kv/get failed",
  ],
  ["a prompt task failed", testOf([call("0/1", "rank", "inference", { status: "failed" })]), "rank failed"],
  ["the run is cut", testOf([], {}, { incomplete: ["limit"] }), "not all of the run is told"],
  [
    "nobody can tell its tasks",
    testOf([], {}, { selection: { state: "unproven", reason: "damaged" } }),
    "not all of the run",
  ],
  ["its input is withheld", testOf([], { input: withheld }), "its input is not told"],
  ["its output is withheld", testOf([], { output: withheld }), "its output is not told"],
  ["an answer is withheld", testOf([tool({ output: withheld })]), "what kv/get answered is not told"],
  ["what was asked is withheld", testOf([tool({ input: withheld })]), "what kv/get answered is not told"],
  ["nothing tells what was called", testOf([tool({ target: withheld })]), "what kv/get answered is not told"],
  ["something of a call is missing", testOf([tool({ incomplete: true })]), "what kv/get answered is not told"],
  ["a call failed", testOf([tool({ status: "failed" })]), "kv/get failed"],
  [
    "one input had two answers",
    testOf([tool({}), tool({ output: { b: 3 } }, "0/2")]),
    "kv/get gave two answers to one input",
  ],
])("no case is made of a test that it could not repeat: %s", (_, told, fault, given = []) => {
  expect(madeCase(told, given)).toEqual({ fault: expect.stringContaining(fault) as string });
});
