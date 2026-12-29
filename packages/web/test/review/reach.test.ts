import { expect, test } from "vitest";

import { changedPaths } from "../../src/review/owners.js";
import { reachedWorkflows, reachText } from "../../src/review/reach.js";
import type { Workflow } from "../../src/settings/document.js";
import { pathsOf } from "../../src/tasks/drafted.js";
import type { TaskEntry } from "../../src/tasks/entries.js";

const task = (name: string, ...targets: string[]): TaskEntry => ({
  name,
  driver: "inference",
  description: "",
  path: "tasks/" + name,
  tools: targets.map(target => ({ alias: target, target })),
});

const tasks = [
  task("triage", "route", "kv/get"),
  task("route", "classify"),
  task("classify"),
  task("constructor", "__proto__"),
  task("__proto__", "constructor"),
  task("digest"),
];

const workflow = (name: string, starts: string, enabled = true, source = "schedule"): Workflow => ({
  id: name + "-id",
  name,
  task: starts,
  trigger: { source, with: {} },
  enabled,
});

const workflows = [
  workflow("triage-new", "triage"),
  workflow("route-off", "route", false),
  workflow("polls-classify", "digest", true, "classify"),
  workflow("protos", "constructor"),
];

/** The workflows a draft that changes `path` reaches. */
const reach = (path: string) =>
  reachedWorkflows(workflows, tasks, changedPaths(new Map([[path, "changed"]]), pathsOf(tasks)));

test("a workflow whose task owns a changed path is reached, switched off or not", () => {
  expect(reach("tasks/route/task.ts")).toEqual(["triage-new", "route-off"]);
});

test("a workflow reaches a task through two bindings, but not one its trigger only polls", () => {
  expect(reach("tasks/classify/task.ts")).toEqual(["triage-new", "route-off"]);
  expect(reach("tasks/digest/task.ts")).toEqual(["polls-classify"]);
});

test("a task named like an object's own key is reached, and a file of no listed task reaches nothing", () => {
  expect(reach("tasks/__proto__/task.ts")).toEqual(["protos"]);
  expect(reach("tasks/new/task.ts")).toEqual([]);
});

test("the panel says which workflows a publish makes the live version for, or that none runs these tasks", () => {
  expect(reachText(["triage-new", "route-off"])).toBe(
    "Publishing makes this the live version for triage-new, route-off, at once.",
  );
  expect(reachText(["protos"])).toBe("Publishing makes this the live version for protos, at once.");
  expect(reachText([])).toBe("No workflow runs these tasks yet.");
});
