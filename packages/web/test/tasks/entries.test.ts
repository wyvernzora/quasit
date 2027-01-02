import { expect, test } from "vitest";

import { shows, taskRows, type Usage } from "../../src/tasks/entries.js";
import { savedTask } from "../support/saved-draft.js";
import { settingsOf, automationOf } from "../support/settings-api.js";

/** A task that has its ID as its name unless it is given one, and calls the tasks of these IDs. */
const task = (taskId: string, calls: readonly string[] = [], name = taskId) =>
  savedTask({ taskId, name, tools: calls.map(id => ({ alias: id, target: { kind: "task", id } })) });
const tasksOf = (...tasks: readonly ReturnType<typeof task>[]) => new Map(tasks.map(each => [each.taskId, each]));

const poll = { producer: { kind: "poll", taskId: "claim", everyMs: 60_000, settings: {} } } as const;
const automations = [
  automationOf({ automationId: "w1", name: "nightly", taskId: "sweep" }),
  automationOf({ automationId: "w2", name: "tickets", taskId: "route", ...poll }),
  automationOf({ automationId: "w3", name: "both", taskId: "claim", ...poll }),
];
const settings = settingsOf({ automations, server: { ...settingsOf().server, failureTaskId: "notify" } });

test("a task is called by the other tasks that call it, and not by what calls another of its name", () => {
  const tasks = tasksOf(
    ...[task("g1", ["g1"], "kv/get"), task("g2", [], "kv/get")],
    ...[task("t1", ["g1"], "ops/b"), task("t2", ["g1", "g2"], "ops/a"), task("t3", ["g2"], "ops/c")],
  );
  const callers = new Map(taskRows(tasks, undefined).map(row => [row.task.taskId, row.callers.map(each => each.name)]));
  expect([callers.get("g1"), callers.get("g2"), callers.get("t1")]).toEqual([
    ["ops/a", "ops/b"],
    ["ops/a", "ops/c"],
    [],
  ]);
});

test("the list tells the automations that start or poll a task, in their order", () => {
  const rows = taskRows(tasksOf(task("claim"), task("route"), task("sweep")), settings);
  expect(rows.map(({ started }) => started)).toEqual([["tickets (polls)", "both (polls)"], ["tickets"], ["nightly"]]);
});

test("the list filters by whether an automation starts or polls, or a task calls each; the failure task is in use", () => {
  const tasks = tasksOf(
    ...[task("route", ["classify"]), task("classify"), task("sweep")],
    ...[task("idle"), task("claim"), task("notify")],
  );
  const rows = taskRows(tasks, settings);
  const shown = (usage: Usage) => rows.filter(row => shows(row, usage)).map(row => row.task.taskId);
  expect(shown("all")).toEqual(["claim", "classify", "idle", "notify", "route", "sweep"]);
  expect(shown("started")).toEqual(["claim", "route", "sweep"]);
  expect(shown("called")).toEqual(["classify"]);
  expect(shown("unused")).toEqual(["idle"]);
});
