import { expect, test } from "vitest";

import {
  deletedPath,
  deletedTasks,
  draftMarks,
  isAdded,
  owningPaths,
  owningTasks,
  shownTasks,
} from "../../src/tasks/drafted.js";
import { answerOf, taskAt } from "../support/fake-tasks.js";
import { changedTasks, taskChanges } from "../../src/draft/overlay.js";

const answer = (...paths: string[]) => answerOf(paths.map(taskAt));
const published = answer("tasks/ops/a", "tasks/ops/b", "tasks/z");
const files = (entries: Record<string, string | null>) => new Map(Object.entries(entries));

const broken = (...paths: string[]) => paths.map(path => ({ path, message: path + "/task.yaml: Invalid YAML" }));

test("a directory whose task does not load is last in its set, or last of all, with the server's message", () => {
  const data = { ...published, unloaded: broken("tasks/ops/new", "tasks/solo") };
  const shown = shownTasks({ data, published }, files({ "tasks/ops/new/task.yaml": "{", "tasks/z/task.ts": "t" }));
  expect(shown?.tasks.map(({ name }) => name)).toEqual(["ops/a", "ops/b", "ops/~new", "z", "~solo"]);
  expect(shown?.tasks[2]).toEqual({
    name: "ops/~new",
    path: "tasks/ops/new",
    description: "tasks/ops/new/task.yaml: Invalid YAML",
    tools: [],
  });
  expect(shown?.marks).toEqual(
    new Map([
      ["tasks/ops/new", "In draft"],
      ["tasks/z", "Changed in draft"],
    ]),
  );
});

test("nothing is shown before any tasks are read, whatever the draft holds", () => {
  expect(shownTasks({ data: undefined, published: undefined }, files({ "tasks/new/task.yaml": "y" }))).toBeUndefined();
});

test("a directory whose task does not load owns its files, in the draft as in Published", () => {
  const data = { ...answer("tasks/a"), unloaded: broken("tasks/a/b") };
  const changes = files({ "tasks/a/b/task.ts": "b1" });
  expect(changedTasks(changes, owningTasks({ data, published }, changes)).rows).toEqual([{ name: "a/~b", count: 1 }]);
  expect(taskChanges(changes, "tasks/a", owningPaths({ data, published }))).toBe(0);
  expect(taskChanges(changes, "tasks/a", owningPaths({ data: undefined, published: data }))).toBe(0);
});

test("a directory of Published's whose task does not load is changed in the draft, not added, and can be reverted", () => {
  const deployed = { ...answer("tasks/z"), unloaded: broken("tasks/ops/a") };
  const repaired = files({ "tasks/ops/a/task.yaml": "y" });
  expect(draftMarks(repaired, answer("tasks/ops/a").tasks, deployed)?.get("tasks/ops/a")).toBe("Changed in draft");
  expect(isAdded(deployed, "tasks/ops/a")).toBe(false);
  const deleting = files({ "tasks/ops/a/task.yaml": null });
  expect(deletedTasks({ published: deployed }, deleting).map(({ name }) => name)).toEqual(["ops/~a"]);
});

test("a task whose manifest the draft deletes still owns its files", () => {
  const draft = files({ "tasks/z/task.yaml": null, "tasks/z/task.ts": null });
  const working = { data: answer("tasks/ops/a"), published };
  expect(deletedTasks(working, draft).map(({ name }) => name)).toEqual(["z"]);
  expect(owningTasks(working, draft).map(({ name }) => name)).toEqual(["ops/a", "z"]);
  expect(owningTasks({ data: published, published }, draft)).toEqual(published.tasks);
});

test("a task the draft adds is marked in draft, one it changes changed in draft, and no other is", () => {
  const changes = files({ "tasks/new/task.yaml": "", "tasks/new/task.ts": "", "tasks/z/cases/a.json": "{}" });
  const tasks = answer("tasks/ops/a", "tasks/z", "tasks/new").tasks;
  expect(draftMarks(changes, tasks, published)).toEqual(
    new Map([
      ["tasks/new", "In draft"],
      ["tasks/z", "Changed in draft"],
    ]),
  );
  // Without Published's own tasks none is said to be changed from it.
  expect([...(draftMarks(changes, tasks, undefined)?.values() ?? [])]).toEqual(["In draft", "In draft"]);
  expect(draftMarks(new Map(), tasks, published)).toBeUndefined();
});

test("a task is not marked for the files of a task inside it that the draft deletes", () => {
  const tasks = answer("tasks/a", "tasks/a/b");
  const draft = files({ "tasks/a/b/task.yaml": null, "tasks/a/b/task.ts": null });
  expect(shownTasks({ data: tasks, published: tasks }, draft)?.marks?.has("tasks/a")).toBe(false);
});

test("a task read inside another owns its files while Published's tasks are unknown", () => {
  const paths = owningPaths({ data: answer("tasks/a", "tasks/a/b"), published: undefined });
  const changes = files({ "tasks/a/b/task.ts": "b1" });
  expect(taskChanges(changes, "tasks/a", paths)).toBe(0);
  expect(taskChanges(changes, "tasks/a/b", paths)).toBe(1);
});

test("a task is only in the draft when Published has none in its directory", () => {
  expect(isAdded(published, "tasks/new")).toBe(true);
  expect(isAdded(published, "tasks/z")).toBe(false);
});

test("the page of a task the draft deletes is found by Published's name, or its marked directory while that is unknown", () => {
  const known = { published: answerOf([{ ...taskAt("tasks/a/b"), name: "x" }]) };
  const draft = files({ "tasks/a/task.ts": "a1", "tasks/a/b/task.yaml": null, "tasks/a/b/task.ts": null });
  expect(deletedPath("x", known, draft)).toBe("tasks/a/b");
  // The header's menu names it so.
  expect(deletedPath("a/~b", { published: undefined }, draft)).toBe("tasks/a/b");
  expect(deletedPath("a/b", { published: undefined }, draft)).toBeUndefined();
  expect(deletedPath("~a", { published: undefined }, draft)).toBeUndefined();
});
