import { expect, test } from "vitest";

import { blockedText } from "../../src/draft/words.js";
import { publishedText } from "../../src/review/flight/words.js";
import { messagePrefill, reviewSub } from "../../src/review/owners.js";
import { reachedWorkflows, reachText } from "../../src/review/reach.js";
import { reviewed } from "../../src/review/reviewed.js";
import type { Workflow } from "../../src/settings/document.js";
import type { TaskEntry } from "../../src/tasks/entries.js";
import { answerOf } from "../support/fake-tasks.js";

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
  const { owned = [], binding } = review ?? {};
  expect(reviewSub(commit, owned)).toBe("On top of Published 0123456 · 2 changed files in route, triage");
  expect(messagePrefill(owned)).toBe("Update 2 files");
  const reached = reachedWorkflows(workflows, binding, owned);
  expect(reached).toBeUndefined();
  expect(reachText(reached)).toBe("What every task calls is not known, so the workflows this reaches are not named.");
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
  const read = { data: answerOf([{ ...triage, name: "a", path: "tasks/a" }]), published: undefined };
  const { owned = [] } = reviewed(commit, { ...draft, files }, read) ?? {};
  expect(owned.map(({ label }) => label)).toEqual(["b/task.ts", "b/task.yaml", "a/task.ts"]);
});

test("tasks that were read own their files, and their workflows are named", () => {
  const { owned = [], binding } = reviewed(commit, draft, { data: answerOf([triage]), published: undefined }) ?? {};
  expect(reviewSub(commit, owned)).toBe("On top of Published 0123456 · 2 changed files in sorting, route");
  expect(reachedWorkflows(workflows, binding, owned)).toEqual(["sort-new"]);
});

test("a task the draft leaves not loading is as Published has it, and a new one goes by its directory", () => {
  const broken = ["triage", "route"].map(name => ({ path: "tasks/helpdesk/" + name, message: "Invalid YAML" }));
  const read = { data: answerOf([], ...broken), published: answerOf([triage]) };
  const { owned = [] } = reviewed(commit, draft, read) ?? {};
  expect(owned.map(({ task }) => task)).toEqual(["helpdesk/~route", "support/sorting"]);
});

test("which workflows a publish reaches is not told while a task does not load, whichever it is", () => {
  const read = { data: answerOf([triage], { path: "tasks/other", message: "Invalid YAML" }), published: undefined };
  const { owned = [], binding } = reviewed(commit, draft, read) ?? {};
  expect(reachedWorkflows(workflows, binding, owned)).toBeUndefined();
  const loading = { ...triage, name: "other", path: "tasks/other" };
  const broken = reviewed(commit, draft, { data: read.data, published: answerOf([triage, loading]) });
  expect(reachedWorkflows(workflows, broken?.binding, broken?.owned ?? [])).toBeUndefined();
  const deleting = { ...draft, files: new Map([["tasks/other/task.yaml", null]]) };
  const deleted = reviewed(commit, deleting, { data: answerOf([triage]), published: read.data });
  expect(reachedWorkflows(workflows, deleted?.binding, deleted?.owned ?? [])).toBeUndefined();
});

test("there is no review until the commit and the draft are read and the read of the tasks has ended", () => {
  const read = { data: answerOf([triage]), published: undefined };
  expect(reviewed(undefined, draft, read)).toBeUndefined();
  expect(reviewed(commit, { ...draft, status: "unread" }, read)).toBeUndefined();
  expect(reviewed(commit, draft, { data: undefined, published: undefined })).toBeUndefined();
});

test("a task the draft deletes still owns its files, and its workflows are named", () => {
  const deleting = { ...draft, files: new Map([["tasks/helpdesk/triage/task.yaml", null]]) };
  const read = { data: answerOf([]), published: answerOf([triage]) };
  const { owned = [], binding } = reviewed(commit, deleting, read) ?? {};
  expect(owned.map(({ task }) => task)).toEqual(["support/sorting"]);
  expect(reachedWorkflows(workflows, binding, owned)).toEqual(["sort-new"]);
});
