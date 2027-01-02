import { expect, test } from "vitest";

import { goBackHash } from "../../src/routes/go-back.js";
import { automationHash, route, runHash, setHash, taskHash } from "../../src/routes/hashes.js";

test.each(["tasks", "automations"] as const)("the %s can be narrowed to a set or the default set", view => {
  for (const narrowed of [{}, { set: "" }, { set: "a b" }]) {
    expect(route(setHash(view, narrowed.set))).toEqual({ view, ...narrowed });
  }
});

test("a hash names the tasks, the automations, or the runs with a run and one of its calls", () => {
  expect(route("#tasks")).toEqual({ view: "tasks" });
  expect(route("#automations")).toEqual({ view: "automations" });
  expect(route("")).toEqual({ view: "runs" });
  expect(route("#runs")).toEqual({ view: "runs" });
  expect(route("#runs/r-1")).toEqual({ view: "runs", runId: "r-1", invocationId: undefined });
  expect(route("#runs/r-1/c-2")).toEqual({ view: "runs", runId: "r-1", invocationId: "c-2" });
  expect(route("#elsewhere/r-1")).toEqual({ view: "runs" });
  expect(route("#editor")).toEqual({ view: "runs" });
  expect(route("#files")).toEqual({ view: "runs" });
  expect(route("#runs/%E0")).toEqual({ view: "runs" });
});

test("an address of an automation from before it was called one still opens it, and none is written", () => {
  for (const rest of ["", "?set=s1", "/new?task=t1", "/w1", "/w1/runs"]) {
    expect(route("#workflows" + rest)).toEqual(route("#automations" + rest));
    expect(route("#workflows" + rest).view).toBe("automations");
  }
  expect(route("#tasks/t1/workflows")).toEqual(route("#tasks/t1/automations"));
  expect(route("#runs?workflow=w1&status=failed")).toEqual(route("#runs?automation=w1&status=failed"));
  expect([automationHash("w1", "runs"), setHash("automations")]).toEqual(["#automations/w1/runs", "#automations"]);
});

test("a hash names the draft's review", () => {
  expect(route("#draft")).toEqual({ view: "draft" });
});

test("a hash names the review of going back, with the task whose history led there if it has one", () => {
  expect(route(goBackHash("a/1", "t&2"))).toEqual({ view: "go-back", activationId: "a/1", task: "t&2" });
  expect(route("#go-back/a1")).toEqual({ view: "go-back", activationId: "a1" });
  expect(route("#go-back/")).toEqual({ view: "runs" });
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
  expect(route("#tasks/t/runs")).toEqual({ view: "tasks", task: "t", tab: "runs" });
  expect(route("#tasks/t/automations")).toEqual({ view: "tasks", task: "t", tab: "automations" });
  expect(route("#tasks/t/history")).toEqual({ view: "tasks", task: "t", tab: "history" });
  expect(route("#tasks/t/history/")).toEqual({ view: "tasks", task: "t", tab: "history" });
  // What follows a tab names nothing.
  expect(route("#tasks/t/runs/c1")).toEqual({ view: "tasks", task: "t", tab: "runs" });
  // A tab the page does not have is none, as without one.
  expect(route("#tasks/t/test")).toEqual({ view: "tasks", task: "t" });
  expect(route("#tasks/t/")).toEqual({ view: "tasks", task: "t" });
  expect(taskHash("support/route-ticket")).toBe("#tasks/support%2Froute-ticket");
  expect(route(taskHash("a b/c"))).toEqual({ view: "tasks", task: "a b/c" });
});
