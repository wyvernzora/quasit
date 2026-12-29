import { expect, test } from "vitest";

import { historySource } from "../../../src/task/history/source.js";
import { answerOf, taskAt } from "../../support/fake-tasks.js";

const task = taskAt("tasks/ops/a");
const published = answerOf([taskAt("tasks/z"), task]);

test("a published task's history is asked for by the name Published has, whatever the draft names it", () => {
  expect(historySource(task, "c0", published)).toEqual({ published: "ops/a", dir: "tasks/ops/a" });
  expect(historySource({ ...task, name: "ops/better" }, "c0", published)).toEqual({
    published: "ops/a",
    dir: "tasks/ops/a",
  });
});

test("a task only the draft has is not published yet, which is not said while Published's tasks are unknown", () => {
  expect(historySource(taskAt("tasks/new"), "c0", published)).toEqual({
    none: "This task is not published yet. Its history starts with the commit that publishes it.",
  });
  const unknown = { none: "The history can be shown once the tasks of the deployed commit are read." };
  expect(historySource(taskAt("tasks/new"), "c0", undefined)).toEqual(unknown);
  // Published has it, by a name nobody knows while it does not load.
  const broken = answerOf([], { path: "tasks/ops/a", message: "Invalid YAML" });
  expect(historySource(task, "c0", broken)).toEqual({
    none: "This task does not load in the deployed commit, so its history cannot be shown.",
  });
});

test("a working tree has no commits, and a mounted task no directory that has any", () => {
  expect(historySource(task, undefined, published)).toEqual({
    none: "The server runs the working tree, so this task has no published commits.",
  });
  const mounted = { name: "crm/sync", unlisted: "mounted", driver: "typescript", description: "", tools: [] } as const;
  expect(historySource(mounted, "c0", published)).toEqual({
    none: "This task comes from a mount, so its files and history are not shown here.",
  });
});
