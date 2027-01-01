import { expect, test } from "vitest";

import type { TaskEntry } from "../../../src/tasks/entries.js";
import { nameError, takenIn } from "../../../src/tasks/create/name.js";
import { answerOf, taskAt } from "../../support/fake-tasks.js";

const mounted: TaskEntry = { name: "crm/sync", unlisted: "mounted", driver: "typescript", description: "", tools: [] };
const tasks = [taskAt("tasks/ops/digest"), mounted];
const files = new Map([
  ["tasks/ops/fresh/task.yaml", "driver: ["],
  ["tasks/ops/deep/inner/task.yaml", "y"],
  ["tasks/ops/gone/task.yaml", null],
]);
const error = (name: string, set = "ops") => nameError(name, set, { tasks, files });

test("a name is asked for, and one that is not a segment of the catalog's names is refused", () => {
  const rule = "Use letters, digits, hyphens, underscores and dots, not starting with a dot.";
  expect(error("")).toBe("Enter a name.");
  expect(["a/b", ".hidden", "two words", "é", "a\n"].map(name => error(name))).toEqual(Array(5).fill(rule));
  expect(["a", "Digest_2", "-x", "0.v1"].map(name => error(name))).toEqual(Array(4).fill(undefined));
  expect(error("cases")).toBe("A directory named cases holds a task’s saved cases. Use another name.");
});

test("a name is taken by a task of its set, and by a directory the draft holds files in", () => {
  expect(error("digest")).toBe("A task named digest already exists.");
  expect(error("fresh")).toBe("A task named fresh already exists.");
});

test("a name the catalog reads a task's file at is refused for that", () => {
  expect(["task.yaml", "task.ts", "task.md"].map(name => error(name))).toEqual([
    "A file named task.yaml belongs to a task. Use another name.",
    "A file named task.ts belongs to a task. Use another name.",
    "A file named task.md belongs to a task. Use another name.",
  ]);
  expect(error("task.yml")).toBeUndefined();
});

test("a name is free in another set, over a set of the draft, and where the draft only deletes", () => {
  expect(error("digest", "")).toBeUndefined();
  expect(error("digest", "reporting")).toBeUndefined();
  expect(error("deep")).toBeUndefined();
  expect(error("gone")).toBeUndefined();
});

const none = new Map<string, string>();
const draft = { status: "read", error: undefined, saving: false, files: none } as const;
const read = { data: answerOf([...tasks, taskAt("tasks/new")]), published: answerOf(tasks), settled: true };

test("a task can be created once the draft, Published's tasks and the working state's are each read", () => {
  expect(takenIn("", draft, read)?.tasks).toEqual([...tasks, taskAt("tasks/new"), ...tasks]);
  expect(takenIn("", { ...draft, status: "unread" }, read)).toBeUndefined();
  expect(takenIn("", { ...draft, status: "off" }, read)).toBeUndefined();
  expect(takenIn("", draft, { ...read, data: undefined })).toBeUndefined();
  expect(takenIn("", draft, { ...read, published: undefined })).toBeUndefined();
  expect(takenIn("", draft, { ...read, error: "invalid" })).toBeUndefined();
  expect(takenIn("", { ...draft, saving: true }, read)).toBeUndefined();
  // What is known is of an earlier draft: it was read again and failed, or its tasks are still being read.
  expect(takenIn("", { ...draft, error: "Failed to fetch" }, read)).toBeUndefined();
  expect(takenIn("", draft, { ...read, settled: false })).toBeUndefined();
});

test("a name is taken by a directory whose task does not load, in the working state as in Published", () => {
  const broken = answerOf(tasks, { path: "tasks/ops/broken", message: "Invalid YAML" });
  const offered = (working: Partial<typeof read>) => {
    const known = takenIn("ops", draft, { ...read, ...working });
    return known && nameError("broken", "ops", known);
  };
  expect(offered({ data: broken })).toBe("A task named broken already exists.");
  expect(offered({ published: broken })).toBe("A task named broken already exists.");
  expect(offered({})).toBeUndefined();
});
