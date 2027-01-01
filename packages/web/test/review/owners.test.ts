import { expect, test } from "vitest";

import { changedPaths, messagePrefill, reviewSub } from "../../src/review/owners.js";

const paths = ["tasks/helpdesk/triage", "tasks/helpdesk/triage/notes", "tasks/__proto__"];
const commit = "0123456789abcdef";

const owned = (files: Record<string, string | null>) => changedPaths(new Map(Object.entries(files)), paths);

test("the sub-line names the tasks that own the changed paths, then the directories of the others", () => {
  const changed = owned({
    "tasks/helpdesk/triage/task.ts": "a",
    "tasks/helpdesk/triage/notes/task.ts": "b",
    "tasks/constructor/task.yaml": "c",
    "tasks/constructor/task.ts": "d",
    "tasks/README.md": "e",
  });
  expect(changed.map(({ path }) => path)).toEqual([
    "tasks/README.md",
    "tasks/constructor/task.ts",
    "tasks/constructor/task.yaml",
    "tasks/helpdesk/triage/notes/task.ts",
    "tasks/helpdesk/triage/task.ts",
  ]);
  expect(reviewSub(commit, changed)).toBe(
    "On top of Published 0123456 · 5 changed files in notes, triage, tasks, constructor",
  );
});

test("the commit message starts with the task the files are of, how many tasks, or how many files of none", () => {
  const triage = { "tasks/helpdesk/triage/task.ts": "a", "tasks/helpdesk/triage/task.md": "b" };
  const other = { "tasks/fresh/task.ts": "c" };
  expect(messagePrefill(owned(triage))).toBe("Update triage");
  expect(messagePrefill(owned({ ...triage, ...other }))).toBe("Update triage");
  expect(messagePrefill(owned({ ...triage, "tasks/helpdesk/triage/notes/task.ts": "d" }))).toBe("Update 2 tasks");
  expect(messagePrefill(owned({ ...other, "README.md": "e" }))).toBe("Update 2 files");
  expect(messagePrefill(owned(other))).toBe("Update 1 file");
});
