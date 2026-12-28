import { expect, test } from "vitest";

import { changedFiles } from "../../../src/task/history/file-changes.js";

const dir = "tasks/support/route";

test("a commit's changes are the files under the task's directory that were added, removed or changed", () => {
  const before = {
    [dir + "/task.ts"]: "old",
    [dir + "/task.yaml"]: "same",
    [dir + "/task.md"]: "gone",
    "tasks/support/route-other/task.ts": "x",
  };
  const after = {
    [dir + "/task.ts"]: "new",
    [dir + "/task.yaml"]: "same",
    [dir + "/cases/one.json"]: "{}",
    "tasks/support/route-other/task.ts": "y",
  };
  expect(changedFiles("support/route", dir, before, after)).toEqual([
    { label: "route/cases/one.json", name: "cases/one.json", after: "{}" },
    { label: "route/task.md", name: "task.md", before: "gone" },
    { label: "route/task.ts", name: "task.ts", before: "old", after: "new" },
  ]);
});

test("with nothing to compare with, every file of the task is new", () => {
  expect(changedFiles("route", "tasks/route", undefined, { "tasks/route/task.ts": "a" })).toEqual([
    { label: "route/task.ts", name: "task.ts", after: "a" },
  ]);
});

test("an empty file is a file, on either side", () => {
  const empty = { "tasks/route/cases/a.json": "" };
  const full = { "tasks/route/cases/a.json": "{}" };
  expect(changedFiles("route", "tasks/route", empty, full)).toEqual([
    { label: "route/cases/a.json", name: "cases/a.json", before: "", after: "{}" },
  ]);
  expect(changedFiles("route", "tasks/route", full, empty)).toEqual([
    { label: "route/cases/a.json", name: "cases/a.json", before: "{}", after: "" },
  ]);
});
