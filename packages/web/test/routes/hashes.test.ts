import { expect, test } from "vitest";

import {
  codeHash,
  commitHash,
  connectionHash,
  copyHash,
  folderHash,
  newWorkflowHash,
  renamedHash,
  route,
  runHash,
  setHash,
  shownRoute,
  taskHash,
  workflowHash,
} from "../../src/routes/hashes.js";

test("a hash names the tasks, the workflows, or the runs with a run and one of its calls", () => {
  expect(route("#tasks")).toEqual({ view: "tasks" });
  expect(route("#workflows")).toEqual({ view: "workflows" });
  expect(route("#files")).toEqual({ view: "files" });
  expect(route("")).toEqual({ view: "runs" });
  expect(route("#runs")).toEqual({ view: "runs" });
  expect(route("#runs/r-1")).toEqual({ view: "runs", runId: "r-1", invocationId: undefined });
  expect(route("#runs/r-1/c-2")).toEqual({ view: "runs", runId: "r-1", invocationId: "c-2" });
  expect(route("#elsewhere/r-1")).toEqual({ view: "runs" });
  expect(route("#editor")).toEqual({ view: "runs" });
  expect(route("#runs/%E0")).toEqual({ view: "runs" });
});

test("a hash names the draft's review, which shows the runs on a server that keeps no draft", () => {
  const review = route("#draft");
  expect(review).toEqual({ view: "draft" });
  expect(shownRoute(review, false)).toBe(review);
  expect(shownRoute(review, true)).toEqual({ view: "runs" });
  expect(shownRoute(route("#tasks"), true)).toEqual({ view: "tasks" });
});

test("a hash names the runs of one workflow, its ID escaped", () => {
  expect(route("#runs?workflow=0d9c%2F1f0e%26x")).toEqual({ view: "runs", workflow: "0d9c/1f0e&x" });
  expect(route("#runs?workflow=")).toEqual({ view: "runs" });
  expect(route("#runs?other=1")).toEqual({ view: "runs" });
  expect(route("#tasks?workflow=w")).toEqual({ view: "tasks" });
});

test("each ID is escaped on its own, so a slash in one cannot name another segment", () => {
  expect(runHash("r/1", "c 2")).toBe("#runs/r%2F1/c%202");
  expect(route(runHash("r/1", "c/2"))).toEqual({ view: "runs", runId: "r/1", invocationId: "c/2" });
  expect(route(runHash("r-1"))).toEqual({ view: "runs", runId: "r-1", invocationId: undefined });
});

test("a hash names a task's page on one of its tabs, the name escaped as one segment", () => {
  expect(route("#tasks/")).toEqual({ view: "tasks" });
  expect(route("#tasks/support%2Froute-ticket")).toEqual({
    view: "tasks",
    task: "support/route-ticket",
    tab: "overview",
  });
  expect(route("#tasks/t/overview")).toEqual({ view: "tasks", task: "t", tab: "overview" });
  expect(route("#tasks/t/code")).toEqual({ view: "tasks", task: "t", tab: "code" });
  expect(route("#tasks/t/runs")).toEqual({ view: "tasks", task: "t", tab: "runs" });
  expect(route("#tasks/t/workflows")).toEqual({ view: "tasks", task: "t", tab: "workflows" });
  expect(route("#tasks/t/history")).toEqual({ view: "tasks", task: "t", tab: "history" });
  expect(route("#tasks/t/history/")).toEqual({ view: "tasks", task: "t", tab: "history" });
  expect(route(commitHash("a/b", "c1"))).toEqual({ view: "tasks", task: "a/b", tab: "history", commit: "c1" });
  expect(commitHash("t", "c/1")).toBe("#tasks/t/history/c%2F1");
  // Only the History tab names a commit.
  expect(route("#tasks/t/runs/c1")).toEqual({ view: "tasks", task: "t", tab: "runs" });
  // A tab the page does not have opens the first.
  expect(route("#tasks/t/test")).toEqual({ view: "tasks", task: "t", tab: "overview" });
  expect(route("#tasks/t/")).toEqual({ view: "tasks", task: "t", tab: "overview" });
  expect(taskHash("support/route-ticket")).toBe("#tasks/support%2Froute-ticket");
  expect(route(taskHash("a b/c"))).toEqual({ view: "tasks", task: "a b/c", tab: "overview" });
});

test("a hash names each screen not built yet, which ignores anything after its name", () => {
  expect(route("#dashboard")).toEqual({ view: "dashboard" });
  expect(route("#notifications")).toEqual({ view: "notifications" });
  expect(route("#settings")).toEqual({ view: "settings" });
  expect(route("#settings/server?x=1")).toEqual({ view: "settings" });
});

test("a hash names the connections or one connection's page, its name escaped", () => {
  expect(route("#connections")).toEqual({ view: "connections" });
  expect(route("#connections/tickets")).toEqual({ view: "connections", connection: "tickets" });
  expect(connectionHash()).toBe("#connections");
  expect(connectionHash("a b/c")).toBe("#connections/a%20b%2Fc");
  expect(route(connectionHash("a b/c"))).toEqual({ view: "connections", connection: "a b/c" });
  expect(route(connectionHash("__proto__"))).toEqual({ view: "connections", connection: "__proto__" });
});

test("a hash names the task list narrowed to a set, which a task's page cannot be mistaken for", () => {
  expect(setHash("support/triage")).toBe("#tasks?set=support%2Ftriage");
  expect(route(setHash("support/triage"))).toEqual({ view: "tasks", set: "support/triage" });
  expect(setHash("")).toBe("#tasks");
  expect(route("#tasks?set=")).toEqual({ view: "tasks" });
  expect(route(taskHash("support/triage"))).toEqual({ view: "tasks", task: "support/triage", tab: "overview" });
  expect(route(taskHash("a?set=b"))).toEqual({ view: "tasks", task: "a?set=b", tab: "overview" });
});

test("a hash names the workflows list narrowed to a folder, unsorted being the empty one", () => {
  expect(folderHash()).toBe("#workflows");
  expect(folderHash("helpdesk/triage")).toBe("#workflows?folder=helpdesk%2Ftriage");
  expect(route(folderHash("helpdesk/triage"))).toEqual({ view: "workflows", folder: "helpdesk/triage" });
  expect(route(folderHash(""))).toEqual({ view: "workflows", folder: "" });
  expect(route("#workflows?other=1")).toEqual({ view: "workflows" });
});

test("a hash names a workflow's page by its ID on one of its tabs", () => {
  expect(workflowHash("0d9c/1f0e")).toBe("#workflows/0d9c%2F1f0e");
  expect(route(workflowHash("0d9c/1f0e"))).toEqual({ view: "workflows", id: "0d9c/1f0e", wfTab: "runs" });
  expect(route(workflowHash("w-1", "config"))).toEqual({ view: "workflows", id: "w-1", wfTab: "config" });
  expect(route(workflowHash("w-1", "code"))).toEqual({ view: "workflows", id: "w-1", wfTab: "code" });
  // A tab the page does not have opens the first.
  expect(route("#workflows/w-1/history")).toEqual({ view: "workflows", id: "w-1", wfTab: "runs" });
});

test("a hash names a new workflow, with the folder and the task it was opened for", () => {
  expect(newWorkflowHash()).toBe("#workflows/new");
  expect(route(newWorkflowHash())).toEqual({ view: "workflows", id: "new" });
  expect(newWorkflowHash("reporting", "ops/post digest")).toBe(
    "#workflows/new?folder=reporting&task=ops%2Fpost+digest",
  );
  expect(route(newWorkflowHash("reporting", "ops/post digest"))).toEqual({
    view: "workflows",
    id: "new",
    folder: "reporting",
    task: "ops/post digest",
  });
  expect(route(newWorkflowHash(""))).toEqual({ view: "workflows", id: "new", folder: "" });
  expect(copyHash("a b")).toBe("#workflows/new?copy=a+b");
  expect(route(copyHash("a b"))).toEqual({ view: "workflows", id: "new", copy: "a b" });
  expect(route("#workflows/new?task=")).toEqual({ view: "workflows", id: "new" });
});

test("a renamed task's address keeps its tab and what follows it", () => {
  expect(renamedHash("#tasks/ops%2Fa/history/c1", "ops/a", "ops/b")).toBe("#tasks/ops%2Fb/history/c1");
  expect(renamedHash("#tasks/ops%2Fa/code/cases/a.json", "ops/a", "ops/b")).toBe("#tasks/ops%2Fb/code/cases/a.json");
  expect(renamedHash("#tasks/ops%2Fa", "ops/a", "ops/b")).toBe("#tasks/ops%2Fb");
  // The same name, and a task that is gone, leave the address alone.
  expect(renamedHash("#tasks/ops%2Fa", "ops/a", "ops/a")).toBeUndefined();
  expect(renamedHash("#tasks/ops%2Fa", "ops/a", undefined)).toBeUndefined();
});

test("a task's address names a file of its Code tab by its path in the task, each segment escaped", () => {
  const code = { view: "tasks", task: "ops/a", tab: "code" };
  expect(codeHash("ops/a")).toBe("#tasks/ops%2Fa/code");
  expect(route(codeHash("ops/a"))).toEqual(code);
  expect(codeHash("ops/a", "cases/late one?.json")).toBe("#tasks/ops%2Fa/code/cases/late%20one%3F.json");
  expect(route(codeHash("ops/a", "cases/late one?.json"))).toEqual({ ...code, file: "cases/late one?.json" });
  expect(route("#tasks/ops%2Fa/code/cases%2Fa.json")).toEqual({ ...code, file: "cases/a.json" });
  expect(route("#tasks/ops%2Fa/code/")).toEqual(code);
  // Only the Code tab names a file.
  expect(route("#tasks/ops%2Fa/runs/task.yaml")).toEqual({ ...code, tab: "runs" });
});
