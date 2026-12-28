import { expect, test } from "vitest";

import { changedTasks, deletesTask, taskChanges } from "../src/draft-overlay.js";

const tasks = [
  { name: "helpdesk/triage", path: "tasks/helpdesk/triage" },
  { name: "helpdesk/triage/notes", path: "tasks/helpdesk/triage/notes" },
  { name: "billing", path: "tasks/billing" },
  { name: "unread" },
  { name: "quiet", path: "tasks/quiet" },
];

test("the menu lists each task that owns changed files, nested ones apart, and the files no task owns", () => {
  const paths = [
    "tasks/helpdesk/triage/task.ts",
    "tasks/helpdesk/triage/notes/task.ts",
    "tasks/helpdesk/triage/notes/task.yaml",
    "tasks/billing/task.md",
    "tasks/billing-old/task.ts",
    "cases/x.json",
  ];
  expect(changedTasks(paths, tasks)).toEqual({
    rows: [
      { name: "billing", count: 1 },
      { name: "helpdesk/triage", count: 1 },
      { name: "helpdesk/triage/notes", count: 2 },
    ],
    other: 2,
  });
});

test("a draft every file of which a task owns has no other files", () => {
  expect(changedTasks(["tasks/quiet/task.ts"], tasks)).toEqual({ rows: [{ name: "quiet", count: 1 }], other: 0 });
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
