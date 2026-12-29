import { expect, test } from "vitest";

import { blockedText } from "../../src/draft/words.js";
import { publishedText } from "../../src/review/flight/words.js";
import { messagePrefill, reviewSub } from "../../src/review/owners.js";
import { reachedWorkflows, reachText } from "../../src/review/reach.js";
import { reviewed } from "../../src/review/reviewed.js";
import type { Workflow } from "../../src/settings/document.js";
import type { TaskEntry } from "../../src/tasks/entries.js";

const commit = "0123456789abcdef";
const draft = {
  status: "read" as const,
  files: new Map([
    ["tasks/helpdesk/triage/task.yaml", "a"],
    ["tasks/helpdesk/route/task.ts", "b"],
  ]),
};
const triage: TaskEntry = {
  name: "support/sorting",
  driver: "typescript",
  description: "",
  path: "tasks/helpdesk/triage",
  tools: [],
};
const workflows: Workflow[] = [
  { id: "w", name: "sort-new", task: "support/sorting", trigger: { source: "schedule" }, enabled: true },
];

test("a draft is reviewed over tasks that could not be read: directories own its files and no workflow is named", () => {
  const review = reviewed(commit, draft, {
    data: undefined,
    published: undefined,
    error: "invalid: tasks/helpdesk/triage/task.yaml: Expected a mapping",
  });
  const { owned = [], listed } = review ?? {};
  expect(reviewSub(commit, owned)).toBe("On top of Published 0123456 · 2 changed files in route, triage");
  expect(messagePrefill(owned)).toBe("Update 2 files");
  const reached = reachedWorkflows(workflows, listed, owned);
  expect(reached).toBeUndefined();
  expect(reachText(reached)).toBe("The tasks could not be read, so the workflows this reaches are not named.");
  expect(blockedText({ saving: false, failure: undefined })).toBeUndefined();
  expect(publishedText(commit, owned.length, reached ?? [], true)).toBe(
    "Published 0123456: 2 files. It is the live version now.",
  );
});

test("a task the draft deletes is told apart from the task around it also while Published's tasks are unknown", () => {
  const files = new Map([
    ["tasks/a/task.ts", "a1"],
    ["tasks/a/b/task.yaml", null],
    ["tasks/a/b/task.ts", null],
  ]);
  const read = { data: { tasks: [{ ...triage, name: "a", path: "tasks/a" }] }, published: undefined };
  const { owned = [] } = reviewed(commit, { ...draft, files }, read) ?? {};
  expect(owned.map(({ label }) => label)).toEqual(["b/task.ts", "b/task.yaml", "a/task.ts"]);
});

test("tasks that were read own their files, and their workflows are named", () => {
  const { owned = [], listed } = reviewed(commit, draft, { data: { tasks: [triage] }, published: undefined }) ?? {};
  expect(reviewSub(commit, owned)).toBe("On top of Published 0123456 · 2 changed files in sorting, route");
  expect(reachedWorkflows(workflows, listed, owned)).toEqual(["sort-new"]);
});

test("there is no review until the commit and the draft are read and the read of the tasks has ended", () => {
  const read = { data: { tasks: [triage] }, published: undefined };
  expect(reviewed(undefined, draft, read)).toBeUndefined();
  expect(reviewed(commit, { ...draft, status: "unread" }, read)).toBeUndefined();
  expect(reviewed(commit, draft, { data: undefined, published: undefined })).toBeUndefined();
});

test("a task the draft deletes still owns its files, and its workflows are named", () => {
  const deleting = { ...draft, files: new Map([["tasks/helpdesk/triage/task.yaml", null]]) };
  const read = { data: { tasks: [] }, published: { tasks: [triage] } };
  const { owned = [], listed } = reviewed(commit, deleting, read) ?? {};
  expect(owned.map(({ task }) => task)).toEqual(["support/sorting"]);
  expect(reachedWorkflows(workflows, listed, owned)).toEqual(["sort-new"]);
});
