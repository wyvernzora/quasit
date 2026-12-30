import { expect, test } from "vitest";

import { offeredFrom } from "../../../src/task/grant-to-task/offered.js";
import { pickerSets } from "../../../src/task/grant-tool/sets.js";
import type { TaskEntry } from "../../../src/tasks/entries.js";
import { taskAt } from "../../support/fake-tasks.js";

const calls = (name: string, ...targets: string[]) => ({
  ...taskAt("tasks/" + name),
  tools: targets.map(target => ({ alias: "other", target })),
});

const tasks: TaskEntry[] = [
  calls("ops/a", "ops/called", "kv/get"),
  calls("ops/called", "deep"),
  calls("deep"),
  { ...calls("ops/prompt"), driver: "inference" },
  calls("rules/caller", "kv/get", "ops/a"),
  calls("rules/far", "rules/caller"),
  { name: "ops/mounted", driver: "typescript", description: "", unlisted: "mounted", tools: [] },
  { name: "ops/broken", description: "Broken", path: "tasks/ops/broken", tools: [] },
];

const offered = () => offeredFrom("ops/a", tasks);

test("every other task that loads and has files is offered under its set, prompt tasks too", () => {
  expect(offered().map(({ target, title, line, writes }) => [target, title, line, writes])).toEqual([
    ["ops/called", "called", "TypeScript task", false],
    ["deep", "deep", "TypeScript task", false],
    ["ops/prompt", "prompt", "Prompt task", false],
    ["rules/caller", "caller", "TypeScript task", false],
    ["rules/far", "far", "TypeScript task", false],
  ]);
  expect(pickerSets(offered(), []).map(({ name }) => name)).toEqual(["ops", "rules", "unsorted"]);
});

test("a task that binds this one under any alias calls it, one that only reaches it can, one it reaches cannot", () => {
  expect(Object.fromEntries(offered().map(({ target, off }) => [target, off]))).toEqual({
    "ops/called": "Would call itself",
    deep: "Would call itself",
    "ops/prompt": undefined,
    "rules/caller": "Already calls it",
    "rules/far": undefined,
  });
});

test("a task that calls this one and is called by it already calls it", () => {
  const ring = [calls("a", "b"), calls("b", "a")];
  expect(offeredFrom("a", ring).map(({ off }) => off)).toEqual(["Already calls it"]);
});
