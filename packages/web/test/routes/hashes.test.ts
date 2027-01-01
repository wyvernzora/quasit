import { expect, test } from "vitest";

import { codeHash, commitHash, route, runHash, shownRoute, taskHash } from "../../src/routes/hashes.js";

test("a hash names the tasks, the workflows, or the runs with a run and one of its calls", () => {
  expect(route("#tasks")).toEqual({ view: "tasks" });
  expect(route("#workflows")).toEqual({ view: "workflows" });
  expect(route("")).toEqual({ view: "runs" });
  expect(route("#runs")).toEqual({ view: "runs" });
  expect(route("#runs/r-1")).toEqual({ view: "runs", runId: "r-1", invocationId: undefined });
  expect(route("#runs/r-1/c-2")).toEqual({ view: "runs", runId: "r-1", invocationId: "c-2" });
  expect(route("#elsewhere/r-1")).toEqual({ view: "runs" });
  expect(route("#editor")).toEqual({ view: "runs" });
  expect(route("#files")).toEqual({ view: "runs" });
  expect(route("#runs/%E0")).toEqual({ view: "runs" });
});

test("a hash names the draft's review, which shows the runs on a server that keeps no draft", () => {
  const review = route("#draft");
  expect(review).toEqual({ view: "draft" });
  expect(shownRoute(review, false)).toBe(review);
  expect(shownRoute(review, true)).toEqual({ view: "runs" });
  expect(shownRoute(route("#tasks"), true)).toEqual({ view: "tasks" });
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
  });
  expect(route("#tasks/t/overview")).toEqual({ view: "tasks", task: "t", tab: "overview" });
  expect(route("#tasks/t/code")).toEqual({ view: "tasks", task: "t", tab: "code" });
  expect(route("#tasks/t/test")).toEqual({ view: "tasks", task: "t", tab: "test" });
  expect(route("#tasks/t/runs")).toEqual({ view: "tasks", task: "t", tab: "runs" });
  expect(route("#tasks/t/workflows")).toEqual({ view: "tasks", task: "t", tab: "workflows" });
  expect(route("#tasks/t/history")).toEqual({ view: "tasks", task: "t", tab: "history" });
  expect(route("#tasks/t/history/")).toEqual({ view: "tasks", task: "t", tab: "history" });
  expect(route(commitHash("a/b", "c1"))).toEqual({ view: "tasks", task: "a/b", tab: "history", commit: "c1" });
  expect(commitHash("t", "c/1")).toBe("#tasks/t/history/c%2F1");
  // Only the History tab names a commit.
  expect(route("#tasks/t/runs/c1")).toEqual({ view: "tasks", task: "t", tab: "runs" });
  // A tab the page does not have is none, as without one.
  expect(route("#tasks/t/tests")).toEqual({ view: "tasks", task: "t" });
  expect(route("#tasks/t/")).toEqual({ view: "tasks", task: "t" });
  expect(taskHash("support/route-ticket")).toBe("#tasks/support%2Froute-ticket");
  expect(route(taskHash("a b/c"))).toEqual({ view: "tasks", task: "a b/c" });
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
