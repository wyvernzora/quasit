import { expect, test } from "vitest";

import { route, runHash, workflowRunsHash } from "../src/route.js";

test("a hash names the tasks, the workflows, or the runs with a run and one of its calls", () => {
  expect(route("#tasks")).toEqual({ view: "tasks" });
  expect(route("#workflows")).toEqual({ view: "workflows" });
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
