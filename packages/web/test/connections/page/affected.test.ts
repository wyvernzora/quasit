import { expect, test } from "vitest";

import { affectedText } from "../../../src/connections/page/affected.js";
import type { Workflow } from "../../../src/settings/document.js";
import type { TaskEntry } from "../../../src/tasks/entries.js";

const task = (name: string, targets: string[]): TaskEntry => ({
  name,
  driver: "inference",
  description: "",
  path: name,
  tools: targets.map(target => ({ alias: target, target })),
});
const workflow = (name: string, taskName: string, enabled: boolean): Workflow => ({
  id: name,
  name,
  task: taskName,
  trigger: { source: "schedule", with: {} },
  enabled,
});

const tasks = [
  task("s/triage", ["survey/list", "s/route"]),
  task("s/route", ["s/notify"]),
  task("s/notify", ["pager/send", "s/route"]),
  task("s/idle", ["survey-api/request"]),
];

test("a broken connection affects the workflows of tasks binding its tools, directly or through other tasks", () => {
  const workflows = [workflow("csat", "s/triage", true), workflow("weekly", "s/route", false)];
  expect(affectedText(workflows, tasks, "survey")).toBe("csat (on)");
  expect(affectedText(workflows, tasks, "pager")).toBe("csat (on), weekly (off)");
});

test("no workflow is affected by a connection no task reaches, nor by one whose name only starts another's", () => {
  expect(affectedText([workflow("idle", "s/idle", true)], tasks, "survey")).toBeUndefined();
  expect(affectedText([workflow("gone", "s/missing", true)], tasks, "survey")).toBeUndefined();
  expect(affectedText([], tasks, "survey")).toBeUndefined();
});

test("tasks named __proto__ and constructor are followed like any other", () => {
  const odd = [task("__proto__", ["constructor"]), task("constructor", ["c/x"])];
  expect(affectedText([workflow("w", "__proto__", true)], odd, "c")).toBe("w (on)");
});
