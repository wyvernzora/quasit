import { expect, test } from "vitest";

import type { CheckAnswer } from "@quasit/api";

import { callsOf, checkedPath } from "../../../src/task/may-call/calls.js";
import type { TaskEntry } from "../../../src/tasks/entries.js";
import { taskAt } from "../../support/fake-tasks.js";

const task = taskAt("tasks/ops/a");
const prompt = { ...task, driver: "inference" };
const mounted: TaskEntry = { name: "ops/a", driver: "typescript", description: "", unlisted: "mounted", tools: [] };
const unloaded = { name: "ops/a", description: "Broken", path: "tasks/ops/a", tools: [] };

const answer: CheckAnswer = {
  ...{ ok: true, diagnostics: [], unreachable: [], unusable: [], unverified: [], types: {} },
  references: [
    { file: "tasks/ops/a/b/task.ts", alias: "get", line: 1, column: 1 },
    { file: "tasks/ops/a/task.ts", alias: "get", line: 7, column: 30 },
    { file: "tasks/ops/a/task.ts", alias: "set", line: 8, column: 3 },
    { file: "tasks/ops/a/task.ts", alias: "get", line: 12, column: 9 },
  ],
  unreferenced: [
    { file: "tasks/ops/a/b/task.yaml", alias: "set" },
    { file: "tasks/ops/a/task.yaml", alias: "list" },
  ],
};

const nothing = { lines: new Map(), never: new Set() };

test("a check of the text shown tells the first line that calls each grant of the task, and those never called", () => {
  expect(callsOf(task, { data: answer, current: true })).toEqual({
    lines: new Map([
      ["get", 7],
      ["set", 8],
    ]),
    never: new Set(["list"]),
  });
});

test("until a check of exactly the text shown has answered it is being read, whatever one of another text found", () => {
  expect(callsOf(task, { current: false })).toBe("reading");
  expect(callsOf(task, { data: answer, current: false })).toBe("reading");
});

test("nothing is known of the calls once the check failed, or of a task that has no code to check", () => {
  expect(callsOf(task, { error: "No.", current: false })).toEqual(nothing);
  for (const other of [prompt, mounted, unloaded]) {
    expect(checkedPath(other)).toBeUndefined();
    expect(callsOf(other, { current: false })).toEqual(nothing);
  }
  expect(checkedPath(task)).toBe("tasks/ops/a");
});
