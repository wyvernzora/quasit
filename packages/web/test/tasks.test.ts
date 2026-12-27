import { expect, test } from "vitest";

import type { Workflow } from "../src/settings.js";
import { calledBy, kindText, shows, startedBy, type TaskEntry, taskRows, type Usage } from "../src/tasks.js";

const task = (name: string, targets: string[] = []): TaskEntry => ({
  name,
  driver: "typescript",
  description: "",
  path: "tasks/" + name,
  tools: targets.map(target => ({ alias: target.slice(target.lastIndexOf("/") + 1), target })),
});

const workflow = (id: string, name: string, extra: Partial<Workflow> = {}): Workflow => ({
  id,
  name: "wf-" + id,
  task: name,
  trigger: { source: "schedule", with: { cron: "0 * * * *" } },
  enabled: true,
  ...extra,
});

test("a task's kind reads in words, or as its driver's name", () => {
  expect(kindText("typescript")).toBe("TypeScript");
  expect(kindText("inference")).toBe("Prompt");
  expect(kindText("shell")).toBe("shell");
});

test("a task is started by the workflows whose task it is, each on, off or broken", () => {
  const workflows = [
    workflow("1", "s/route"),
    workflow("2", "s/other"),
    workflow("3", "s/route", { enabled: false }),
    workflow("4", "s/route"),
  ];
  const problems = [{ path: "/settings/workflows/3/task", code: "unknown_task", message: "Unknown task" }];
  expect(startedBy(workflows, problems, "s/route").map(({ workflow, status }) => [workflow.id, status])).toEqual([
    ["1", "on"],
    ["3", "off"],
    ["4", "broken"],
  ]);
  expect(startedBy(workflows, problems, "s/none")).toEqual([]);
});

test("a task is called by the other tasks that bind it", () => {
  const tasks = [task("a", ["c", "x/tool"]), task("b", ["c"]), task("c", ["c"]), task("d", ["x/c"])];
  expect(calledBy(tasks, "c")).toEqual(["a", "b"]);
  expect(calledBy(tasks, "a")).toEqual([]);
});

test("the list filters by a piece of the name and by whether a workflow starts or a task calls each", () => {
  const tasks = [task("s/route", ["s/classify"]), task("s/classify"), task("s/sweep"), task("s/idle")];
  const rows = taskRows(tasks, [workflow("1", "s/route"), workflow("2", "s/sweep", { enabled: false })], []);
  const names = (text: string, usage: Usage) => rows.filter(row => shows(row, text, usage)).map(row => row.task.name);
  expect(names("", "all")).toEqual(["s/route", "s/classify", "s/sweep", "s/idle"]);
  expect(names("", "started")).toEqual(["s/route", "s/sweep"]);
  expect(names("", "called")).toEqual(["s/classify"]);
  expect(names("", "unused")).toEqual(["s/idle"]);
  expect(names(" ROUTE ", "all")).toEqual(["s/route"]);
  expect(names("s/", "unused")).toEqual(["s/idle"]);
  expect(names("route", "called")).toEqual([]);
});
