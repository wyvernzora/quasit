import { expect, test } from "vitest";

import { changedTasks } from "../src/draft-overlay.js";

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
