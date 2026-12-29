import { expect, test } from "vitest";

import { changedTasks, deletesTask, ownFiles, taskChanges, taskRevert, without } from "../../src/draft/overlay.js";

/** A draft that changes each of `paths`, deleting none. */
const changes = (...paths: string[]) => new Map(paths.map(path => [path, "changed"]));

const tasks = [
  { name: "helpdesk/triage", path: "tasks/helpdesk/triage" },
  { name: "helpdesk/triage/notes", path: "tasks/helpdesk/triage/notes" },
  { name: "billing", path: "tasks/billing" },
  { name: "unread" },
  { name: "quiet", path: "tasks/quiet" },
];

test("the menu lists each task that owns changed files, nested ones apart, and the files no task owns", () => {
  const files = changes(
    "tasks/helpdesk/triage/task.ts",
    "tasks/helpdesk/triage/notes/task.ts",
    "tasks/helpdesk/triage/notes/task.yaml",
    "tasks/billing/task.md",
    "tasks/billing-old/task.ts",
    "cases/x.json",
  );
  expect(changedTasks(files, tasks)).toEqual({
    rows: [
      { name: "billing", count: 1 },
      { name: "helpdesk/triage", count: 1 },
      { name: "helpdesk/triage/notes", count: 2 },
    ],
    other: 2,
  });
});

test("a draft every file of which a task owns has no other files", () => {
  expect(changedTasks(changes("tasks/quiet/task.ts"), tasks)).toEqual({
    rows: [{ name: "quiet", count: 1 }],
    other: 0,
  });
});

test("a directory no task was read of goes by a name no task can have, whatever the others are named", () => {
  const files = new Map([
    ["tasks/b/task.yaml", "{"],
    ["tasks/ops/c/task.yaml", null],
  ]);
  const named = [
    { name: "b", path: "tasks/a" },
    { name: "tasks/b", path: "tasks/z" },
  ];
  expect(changedTasks(files, named).rows.map(({ name }) => name)).toEqual(["~b", "ops/~c"]);
});

test("a task whose manifest the draft deletes owns its files also while nothing else tells of the task", () => {
  const files = new Map([
    ["tasks/a/task.ts", "a1"],
    ["tasks/a/b/task.yaml", null],
    ["tasks/a/b/task.ts", null],
  ]);
  expect(taskChanges(files, "tasks/a", ["tasks/a"])).toBe(1);
  expect(without(files, [{ revert: taskRevert("tasks/a", ["tasks/a"]) }]).size).toBe(2);
});

const taskPaths = ["tasks/helpdesk/triage", "tasks/helpdesk/triage/notes", "tasks/billing"];

test("a task's page counts the draft's files that are its own, and marks nothing while the draft has none", () => {
  const files = new Map([
    ["tasks/helpdesk/triage/task.ts", "t"],
    ["tasks/helpdesk/triage/notes/task.ts", "n"],
    ["tasks/helpdesk/triage/notes/task.md", null],
  ]);
  expect(taskChanges(files, "tasks/helpdesk/triage", taskPaths)).toBe(1);
  expect(taskChanges(files, "tasks/helpdesk/triage/notes", taskPaths)).toBe(2);
  expect(taskChanges(files, "tasks/billing", taskPaths)).toBe(0);
  expect(taskChanges(files, undefined, taskPaths)).toBe(0);
  expect(taskChanges(new Map(), "tasks/billing", taskPaths)).toBeUndefined();
});

test("a task is not in a draft that deletes its manifest", () => {
  const files = new Map([
    ["tasks/billing/task.yaml", null],
    ["tasks/helpdesk/triage/task.yaml", "changed"],
  ]);
  expect(deletesTask(files, "tasks/billing")).toBe(true);
  expect(deletesTask(files, "tasks/helpdesk/triage")).toBe(false);
  expect(deletesTask(files, undefined)).toBe(false);
});

test("a task the draft adds owns its files apart from the task that holds it, with its own row", () => {
  const files = new Map([
    ["tasks/billing/task.ts", "b"],
    ["tasks/billing/refunds/task.yaml", "name: billing/refunds"],
    ["tasks/billing/refunds/task.ts", "r"],
  ]);
  expect(changedTasks(files, tasks)).toEqual({
    rows: [
      { name: "billing", count: 1 },
      { name: "billing/~refunds", count: 2 },
    ],
    other: 0,
  });
  expect(taskChanges(files, "tasks/billing", taskPaths)).toBe(1);
  expect(ownFiles(files, "tasks/billing", taskPaths)).toEqual(["tasks/billing/task.ts"]);
  expect(taskRevert("tasks/billing", taskPaths)("tasks/billing/refunds/task.ts", files)).toBe(false);
  expect(taskRevert("tasks/billing", taskPaths)("tasks/billing/task.ts", files)).toBe(true);
});

test("a task the draft deletes still owns its files, so that reverting it brings them back", () => {
  const files = new Map([
    ["tasks/billing/task.yaml", null],
    ["tasks/billing/task.ts", null],
  ]);
  expect(ownFiles(files, "tasks/billing", taskPaths)).toEqual(["tasks/billing/task.yaml", "tasks/billing/task.ts"]);
  expect(taskRevert("tasks/billing", taskPaths)("tasks/billing/task.yaml", files)).toBe(true);
});
