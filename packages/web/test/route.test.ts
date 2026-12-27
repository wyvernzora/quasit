import { expect, test } from "vitest";

import { route, runHash, setHash, taskHash, workflowRunsHash } from "../src/route.js";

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

test("a hash names the runs of one workflow, its ID escaped", () => {
  expect(workflowRunsHash("0d9c/1f0e&x")).toBe("#runs?workflow=0d9c%2F1f0e%26x");
  expect(route(workflowRunsHash("0d9c/1f0e&x"))).toEqual({ view: "runs", workflow: "0d9c/1f0e&x" });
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
  expect(route("#tasks/t/runs")).toEqual({ view: "tasks", task: "t", tab: "runs" });
  // A tab the page does not have opens the first.
  expect(route("#tasks/t/code")).toEqual({ view: "tasks", task: "t", tab: "overview" });
  expect(route("#tasks/t/")).toEqual({ view: "tasks", task: "t", tab: "overview" });
  expect(taskHash("support/route-ticket")).toBe("#tasks/support%2Froute-ticket");
  expect(route(taskHash("a b/c"))).toEqual({ view: "tasks", task: "a b/c", tab: "overview" });
});

test("a hash names each screen not built yet, which ignores anything after its name", () => {
  expect(route("#dashboard")).toEqual({ view: "dashboard" });
  expect(route("#notifications")).toEqual({ view: "notifications" });
  expect(route("#connections")).toEqual({ view: "connections" });
  expect(route("#settings")).toEqual({ view: "settings" });
  expect(route("#settings/server?x=1")).toEqual({ view: "settings" });
});

test("a hash names the task list narrowed to a set, which a task's page cannot be mistaken for", () => {
  expect(setHash("support/triage")).toBe("#tasks?set=support%2Ftriage");
  expect(route(setHash("support/triage"))).toEqual({ view: "tasks", set: "support/triage" });
  expect(setHash("")).toBe("#tasks");
  expect(route("#tasks?set=")).toEqual({ view: "tasks" });
  expect(route(taskHash("support/triage"))).toEqual({ view: "tasks", task: "support/triage", tab: "overview" });
  expect(route(taskHash("a?set=b"))).toEqual({ view: "tasks", task: "a?set=b", tab: "overview" });
});
