import { expect, test } from "vitest";

import { changedTasks, taskChanges } from "../../src/draft/overlay.js";
import { deletedTasks, entriesOf, isAdded, owningPaths, owningTasks } from "../../src/tasks/drafted.js";
import { answerOf, taskAt } from "../support/fake-tasks.js";

const answer = (...paths: string[]) => answerOf(paths.map(taskAt));
const published = answer("tasks/ops/a", "tasks/ops/b", "tasks/z");
const files = (entries: Record<string, string | null>) => new Map(Object.entries(entries));

const broken = (...paths: string[]) =>
  paths.map(path => ({ path, message: "3604fa611eaa:" + path + "/task.yaml: Invalid YAML" }));

test("a directory whose task does not load is last in its set, or last of all, with its file and the error", () => {
  const data = { ...published, unloaded: broken("tasks/ops/new", "tasks/solo") };
  const shown = entriesOf(data);
  expect(shown.map(({ name }) => name)).toEqual(["ops/a", "ops/b", "ops/new", "z", "solo"]);
  expect(shown[2]).toEqual({
    name: "ops/new",
    path: "tasks/ops/new",
    description: "new/task.yaml: Invalid YAML",
    tools: [],
  });
});

test("a directory of Published's whose task does not load is not added by the draft, and can be reverted", () => {
  const deployed = { ...answer("tasks/z"), unloaded: broken("tasks/ops/a") };
  expect(isAdded(deployed, "tasks/ops/a")).toBe(false);
  const deleting = files({ "tasks/ops/a/task.yaml": null });
  expect(deletedTasks({ published: deployed }, deleting).map(({ name }) => name)).toEqual(["ops/a"]);
});

test("a task whose manifest the draft deletes still owns its files", () => {
  const draft = files({ "tasks/z/task.yaml": null, "tasks/z/task.ts": null });
  const working = { data: answer("tasks/ops/a"), published };
  expect(deletedTasks(working, draft).map(({ name }) => name)).toEqual(["z"]);
  expect(owningTasks(working, draft).map(({ name }) => name)).toEqual(["ops/a", "z"]);
  expect(owningTasks({ data: published, published }, draft)).toEqual(published.tasks);
});

test("a task is only in the draft when Published has none in its directory", () => {
  expect(isAdded(published, "tasks/new")).toBe(true);
  expect(isAdded(published, "tasks/z")).toBe(false);
});

test("a directory whose task does not load owns its files, in the draft as in Published", () => {
  const data = { ...answer("tasks/a"), unloaded: broken("tasks/a/b") };
  const changes = files({ "tasks/a/b/task.ts": "b1" });
  expect(changedTasks(changes, owningPaths({ data, published })).rows).toEqual([{ name: "a/b", count: 1 }]);
  expect(taskChanges(changes, "tasks/a", owningPaths({ data, published }))).toBe(0);
  expect(taskChanges(changes, "tasks/a", owningPaths({ data: undefined, published: data }))).toBe(0);
});
