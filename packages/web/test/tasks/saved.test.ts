import { expect, test } from "vitest";

import { taskRows } from "../../src/tasks/entries.js";
import { draftMarks, entryOf, settingsOf, usedName } from "../../src/tasks/saved.js";
import { savedTask } from "../support/saved-draft.js";

const linkTo = (kind: "task" | "connection", id: string, tool?: string) => ({
  ...{ alias: id, link: { spelling: "old/" + id, target: { kind, id, ...(tool && { tool }) } } },
});
const route = savedTask({ tools: [linkTo("task", "t2"), linkTo("connection", "c1", "find"), linkTo("task", "t9")] });
const sweep = savedTask({ taskId: "t2", name: "ops/sweep" });
const tasks = new Map([route, sweep].map(task => [task.taskId, task]));

test("a saved task names what it may call as that is named now, and nothing that is gone", () => {
  const connections = [{ connectionId: "c1", name: "crm" }] as unknown as Parameters<typeof entryOf>[1]["connections"];
  const targets = entryOf(route, { tasks, connections }).tools.map(({ target }) => target);
  expect(targets).toEqual(["ops/sweep", "crm/find"]);
});

test("a task's row has the live workflows that start and poll it, found by its ID", () => {
  const every = { producer: { kind: "poll", taskId: "t1", everyMs: 60_000 }, enabled: true, input: {} };
  const workflows = [{ ...every, workflowId: "w1", name: "sweep", taskId: "t2" }];
  const live = { workflows, server: { failureTaskId: "t2" } } as unknown as Parameters<typeof settingsOf>[0];
  const settings = settingsOf(live, taskId => tasks.get(taskId)?.name ?? taskId);
  const entries = [...tasks.values()].map(task => entryOf(task, { tasks, connections: undefined }));
  expect(taskRows(entries, settings, [])).toMatchObject([
    { started: ["sweep (polls)"], told: false, callers: [] },
    { starters: [{ workflow: { trigger: { every: 60 } }, status: "on" }], told: true, callers: ["ops/route"] },
  ]);
});

test("what is live is not of a new task that has the name of the one it uses", () => {
  const old = savedTask({ taskId: "t0", name: "ops/sweep" });
  const drafted = { snapshotId: "d1", tasks, cases: [] };
  const live = { ...drafted, tasks: new Map([["t0", old]]) };
  expect([usedName("t0", drafted, live), usedName("t0", live, live)]).toEqual(["t0", "ops/sweep"]);
});

test("the list marks what differs from what is live, and nothing while that is not read", () => {
  const live = new Map([["t1", savedTask({ versionId: "t1-0" })]]);
  expect([...(draftMarks(tasks, live) ?? [])]).toEqual([
    ["ops/route", "Changed in draft"],
    ["ops/sweep", "In draft"],
  ]);
  expect([draftMarks(tasks, tasks), draftMarks(tasks, undefined)]).toEqual([undefined, undefined]);
});
