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
import { taskAt } from "../support/fake-tasks.js";
import { changedTasks, taskChanges } from "../../src/draft/overlay.js";

const answer = (...paths: string[]) => ({ tasks: paths.map(taskAt) });
const published = answer("tasks/ops/a", "tasks/ops/b", "tasks/z");
const files = (entries: Record<string, string | null>) => new Map(Object.entries(entries));
const stored = (entries: Record<string, string | null>) => ({ files: files(entries), stored: files(entries) });
const none = { data: undefined, published: undefined };
const names = (shown: ReturnType<typeof shownTasks>) => shown?.tasks.map(({ name }) => name);

test("a stored manifest the read did not list is a task last in its set, or last of all", () => {
  const draft = stored({ "tasks/ops/new/task.yaml": "{", "tasks/ops/new/task.md": "Say", "tasks/solo/task.yaml": "{" });
  // The refusal names a file, which the row does not repeat: it may be another directory's.
  const error = "invalid: c0:tasks/ops/new/task.yaml: Invalid YAML";
  const shown = shownTasks({ data: published, published, error, settled: true }, draft);
  expect(names(shown)).toEqual(["ops/a", "ops/b", "ops/~new", "z", "~solo"]);
  expect(shown?.tasks[2]).toEqual({
    name: "ops/~new",
    path: "tasks/ops/new",
    driver: "inference",
    description: "The tasks could not be read with it",
    tools: [],
  });
  expect(shown?.tasks[4]?.driver).toBe("typescript");
  expect(shown?.unread).toEqual(new Set(["tasks/ops/new", "tasks/solo"]));
});

test("a manifest is not called unread while its read is under way, nor once it is listed, nor before any read", () => {
  const draft = stored({ "tasks/new/task.yaml": "driver: typescript" });
  expect(names(shownTasks({ data: published, published, settled: false }, draft))).toEqual(["ops/a", "ops/b", "z"]);
  const listed = shownTasks({ data: answer("tasks/new"), published, settled: true }, draft);
  expect(listed?.unread.size).toBe(0);
  expect(names(listed)).toEqual(["new"]);
  expect(shownTasks({ ...none, settled: false }, draft)).toBeUndefined();
  // While the tasks are read again after a refusal its rows stay.
  expect(names(shownTasks({ data: published, published, error: "invalid", settled: false }, draft))).toContain("~new");
});

test("a manifest only the page holds yet is not called unread, no read having been asked for with it", () => {
  const unsent = { files: files({ "tasks/new/task.yaml": "y" }), stored: files({}) };
  expect(shownTasks({ data: published, published, settled: true }, unsent)?.unread.size).toBe(0);
});

test("the draft's own manifests are listed when no tasks could be read at all, and nothing without any", () => {
  const draft = stored({ "tasks/ops/new/task.yaml": "y", "tasks/z/task.ts": "t" });
  const refused = { ...none, error: "Failed to fetch", settled: true };
  const shown = shownTasks(refused, draft);
  expect(names(shown)).toEqual(["ops/~new"]);
  expect(shown?.unread).toEqual(new Set(["tasks/ops/new"]));
  expect(shownTasks(refused, stored({ "tasks/z/task.ts": "t" }))).toBeUndefined();
});

test("a task only the draft had is not shown once its manifest is reverted, though the read stays refused", () => {
  const data = answer("tasks/new", "tasks/z");
  const refused = { data, published: answer("tasks/z"), error: "invalid", settled: true };
  expect(names(shownTasks(refused, stored({ "tasks/new/task.yaml": "y", "tasks/z/task.yaml": "{" })))).toEqual([
    "new",
    "z",
  ]);
  expect(names(shownTasks(refused, stored({ "tasks/z/task.yaml": "{" })))).toEqual(["z"]);
  // While Published's tasks are unknown no task can be reverted, so the draft still holds what it added.
  const unknown = { ...refused, published: undefined };
  expect(names(shownTasks(unknown, stored({ "tasks/new/task.yaml": "y" })))).toEqual(["new", "z"]);
  const mounted = { name: "crm/sync", unlisted: "mounted", driver: "typescript", description: "", tools: [] } as const;
  expect(names(shownTasks({ data: { tasks: [mounted] }, published, settled: true }, stored({})))).toEqual(["crm/sync"]);
});

test("a manifest not read goes by a name no task can have, in the list as in the header's menu", () => {
  const renamed = { tasks: ["b", "tasks/b"].map((name, at) => ({ ...taskAt("tasks/a" + String(at)), name })) };
  const draft = stored({ "tasks/b/task.yaml": "{" });
  const shown = shownTasks({ data: renamed, published: renamed, error: "invalid", settled: true }, draft);
  expect(names(shown)).toEqual(["b", "~b", "tasks/b"]);
  expect(shown?.tasks[1]?.path).toBe("tasks/b");
  expect(changedTasks(draft.files, renamed.tasks).rows).toEqual([{ name: "~b", count: 1 }]);
});

test("a task whose manifest the draft deletes is not shown, and still owns its files", () => {
  const draft = stored({ "tasks/z/task.yaml": null, "tasks/z/task.ts": null });
  const working = { data: answer("tasks/ops/a"), published, settled: true };
  expect(names(shownTasks({ data: published, published, settled: true }, draft))).toEqual(["ops/a", "ops/b"]);
  expect(names(shownTasks(working, draft))).toEqual(["ops/a"]);
  const unsent = { ...draft, stored: files({}) };
  expect(names(shownTasks({ data: published, published, settled: true }, unsent))).toEqual(["ops/a", "ops/b"]);
  expect(deletedTasks(working, draft.files).map(({ name }) => name)).toEqual(["z"]);
  expect(owningTasks(working, draft.files).map(({ name }) => name)).toEqual(["ops/a", "z"]);
  expect(owningTasks({ data: published, published }, draft.files)).toEqual(published.tasks);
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
  const draft = stored({ "tasks/a/b/task.yaml": null, "tasks/a/b/task.ts": null });
  expect(shownTasks({ data: tasks, published: tasks, settled: true }, draft)?.marks?.has("tasks/a")).toBe(false);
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
  const known = { published: { tasks: [{ ...taskAt("tasks/a/b"), name: "x" }] } };
  const draft = files({ "tasks/a/task.ts": "a1", "tasks/a/b/task.yaml": null, "tasks/a/b/task.ts": null });
  expect(deletedPath("x", known, draft)).toBe("tasks/a/b");
  // The header's menu names it so.
  expect(deletedPath("a/~b", { published: undefined }, draft)).toBe("tasks/a/b");
  expect(deletedPath("a/b", { published: undefined }, draft)).toBeUndefined();
  expect(deletedPath("~a", { published: undefined }, draft)).toBeUndefined();
});
