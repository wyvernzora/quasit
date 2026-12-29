import { expect, test } from "vitest";

import { changedPaths, messagePrefill, reviewSub } from "../../src/review/owners.js";

const tasks = [
  { name: "helpdesk/triage", path: "tasks/helpdesk/triage" },
  { name: "helpdesk/triage/notes", path: "tasks/helpdesk/triage/notes" },
  { name: "__proto__", path: "tasks/__proto__" },
  { name: "mounted" },
];
const commit = "0123456789abcdef";

const owned = (files: Record<string, string | null>) => changedPaths(new Map(Object.entries(files)), tasks);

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

test("one changed file is one, also in a task the draft deletes or one named like an object's own key", () => {
  expect(reviewSub(commit, owned({ [["tasks", "__proto__", "task.ts"].join("/")]: "x" }))).toBe(
    "On top of Published 0123456 · 1 changed file in __proto__",
  );
  expect(reviewSub(commit, owned({ "tasks/helpdesk/triage/task.yaml": null }))).toBe(
    "On top of Published 0123456 · 1 changed file in triage",
  );
});

test("without changes the sub-line says so and names what runs", () => {
  expect(reviewSub(commit, [])).toBe("No changed files. Published 0123456 is what runs.");
});

test("a file is labelled from its task's last segment, a task the draft adds included, else from its directory", () => {
  const labels = owned({
    "tasks/helpdesk/triage/cases/a.json": "",
    "tasks/fresh/task.yaml": "",
    "tasks/fresh/sub/b.ts": "",
    "shared/lib/c.ts": "",
    "top.md": "",
  }).map(({ label }) => label);
  expect(labels).toEqual(["lib/c.ts", "fresh/sub/b.ts", "fresh/task.yaml", "triage/cases/a.json", "top.md"]);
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
