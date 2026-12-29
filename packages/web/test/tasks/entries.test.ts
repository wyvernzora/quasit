import { expect, test } from "vitest";

import type { Workflow } from "../../src/settings/document.js";
import { markedName } from "../../src/tasks/directory.js";
import {
  calledBy,
  failureTask,
  isUnloaded,
  kindText,
  rowInView,
  shows,
  startedBy,
  startedText,
  type TaskEntry,
  taskRows,
  type Usage,
} from "../../src/tasks/entries.js";
import { answerOf } from "../support/fake-tasks.js";

const task = (name: string, targets: string[] = []): TaskEntry => ({
  name,
  driver: "typescript",
  description: "",
  path: "tasks/" + name,
  tools: targets.map(target => ({ alias: target.slice(target.lastIndexOf("/") + 1), target })),
});

/** The entry of the directory `tasks/<name>` whose task does not load. */
const unloaded = (name: string): TaskEntry => ({
  name: markedName("tasks/" + name),
  path: "tasks/" + name,
  description: "Invalid YAML",
  tools: [],
});

const workflow = (id: string, name: string, extra: Partial<Workflow> = {}): Workflow => ({
  id,
  name: "wf-" + id,
  task: name,
  trigger: { source: "schedule", with: { cron: "0 * * * *" } },
  enabled: true,
  ...extra,
});

test("a task's kind reads in words, or as its driver's name, or a dash for a directory whose task does not load", () => {
  expect(kindText("typescript")).toBe("TypeScript");
  expect(kindText("inference")).toBe("Prompt");
  expect(kindText("shell")).toBe("shell");
  expect(kindText(unloaded("ops/new").driver)).toBe("—");
  expect([unloaded("ops/new"), task("ops/new")].map(isUnloaded)).toEqual([true, false]);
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

test("the list filters by whether a workflow starts or polls, or a task calls each; the failure task is in use", () => {
  const tasks = [task("s/route", ["s/classify"]), task("s/classify"), task("s/sweep"), task("s/idle")];
  const tasks2 = [...tasks, task("s/claim"), task("s/notify")];
  const poll = workflow("3", "s/route", { trigger: { source: "s/claim", every: 60 } });
  const workflows = [workflow("1", "s/route"), workflow("2", "s/sweep", { enabled: false }), poll];
  const rows = taskRows(tasks2, { workflows, server: { onFailure: "s/notify" } }, []);
  const names = (usage: Usage) => rows.filter(row => shows(row, usage)).map(row => row.task.name);
  expect(names("all")).toEqual(["s/route", "s/classify", "s/sweep", "s/idle", "s/claim", "s/notify"]);
  expect(names("started")).toEqual(["s/route", "s/sweep", "s/claim"]);
  expect(names("called")).toEqual(["s/classify"]);
  expect(names("unused")).toEqual(["s/idle"]);
});

test("who starts a task reads as its workflows in order, a poller marked, else the failure task, else a dash", () => {
  const tasks = [task("s/route"), task("s/claim"), task("s/notify"), task("s/idle")];
  const workflows = [
    workflow("1", "s/route"),
    workflow("2", "s/route", { trigger: { source: "s/claim", every: 60 } }),
    workflow("3", "s/claim"),
    workflow("4", "s/route", { trigger: { source: "s/claim", every: 30 } }),
  ];
  const rows = taskRows(tasks, { workflows, server: { onFailure: "s/notify" } }, []);
  expect(rows.map(startedText)).toEqual([
    "wf-1, wf-2, wf-4",
    "wf-2 (polls), wf-3, wf-4 (polls)",
    "Told about failures",
    "—",
  ]);
});

test("a schedule polls no task, so a task named schedule is started only by the workflows whose task it is", () => {
  const tasks = [task("schedule"), task("s/route")];
  const workflows = [workflow("1", "s/route"), workflow("2", "schedule")];
  const rows = taskRows(tasks, { workflows }, []);
  expect(rows.map(startedText)).toEqual(["wf-2", "wf-1"]);
});

test("the failure task is the one the server settings name, and none when they name none", () => {
  expect(failureTask({ workflows: [], server: { onFailure: "s/notify" } })).toBe("s/notify");
  expect(failureTask({ workflows: [], server: {} })).toBeUndefined();
  expect(failureTask({ workflows: [] })).toBeUndefined();
  expect(failureTask(undefined)).toBeUndefined();
});

const found = (tasks: readonly TaskEntry[], name: string, last?: TaskEntry, published?: TaskEntry[]) =>
  rowInView(taskRows(tasks, undefined, []), name, last, published && answerOf(published))?.task;

test("a name leads to the task so named, whatever the page showed before and Published has", () => {
  const taken = { ...task("ops/a"), name: "ops/b" };
  const tasks = [taken, { ...task("ops/b"), name: "ops/c" }];
  expect(found(tasks, "ops/b", task("ops/b"), [task("ops/b")])).toBe(taken);
  expect(found(tasks, "ops/none", task("ops/b"), [task("ops/b")])).toBeUndefined();
});

test("a name no task has leads to the directory of the task shown under it, else of Published's", () => {
  const renamed = { ...task("ops/a"), name: "ops/better" };
  const tasks = [task("ops/b"), renamed];
  expect(found(tasks, "ops/a", task("ops/a"))).toBe(renamed);
  expect(found(tasks, "ops/a", undefined, [task("ops/a")])).toBe(renamed);
  expect(found(tasks, "ops/a", task("ops/a"), [{ ...task("ops/b"), name: "ops/a" }])).toBe(renamed);
  expect(found([unloaded("ops/a")], "ops/a", task("ops/a"))).toEqual(unloaded("ops/a"));
  expect(found([unloaded("ops/a")], "ops/a", undefined, [task("ops/a")])).toEqual(unloaded("ops/a"));
  expect(found(tasks, "ops/a")).toBeUndefined();
});

test("a marked address leads to its directory, whose task loads or not and whatever it is named", () => {
  const renamed = { ...task("ops/deep/a"), name: "x" };
  const tasks = [task("ops/b"), renamed, task("solo"), unloaded("ops/new")];
  expect(found(tasks, "ops/~new")).toEqual(unloaded("ops/new"));
  expect(found(tasks, "ops/~b", unloaded("ops/b"))?.name).toBe("ops/b");
  expect(found(tasks, "ops/deep/~a")).toBe(renamed);
  expect(found(tasks, "~solo")?.name).toBe("solo");
  expect(found(tasks, "ops/~gone")).toBeUndefined();
});

test("the page forgets the task it showed once no row matches, so a rename meanwhile moves nobody", () => {
  const shown = found([task("ops/a")], "ops/a");
  expect(shown).toBeDefined();
  expect(found([task("ops/b")], "ops/a", shown)).toBeUndefined();
  const left = found([task("ops/a")], "ops/none", shown);
  expect(found([{ ...task("ops/a"), name: "ops/c" }], "ops/a", left)).toBeUndefined();
});
