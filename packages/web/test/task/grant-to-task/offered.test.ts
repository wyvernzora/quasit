import { expect, test } from "vitest";

import { linkToTask } from "../../../src/draft/task-values.js";
import { offeredFrom } from "../../../src/task/grant-to-task/offered.js";
import { pickerSets } from "../../../src/task/grant-tool/sets.js";
import { savedTask } from "../../support/saved-draft.js";

const calls = (name: string, ...called: string[]) =>
  savedTask({
    ...{ taskId: name, name },
    tools: called.map(target => ({ alias: "other", link: linkToTask(savedTask({ taskId: target, name: "was" })) })),
  });

const tasks = [
  calls("ops/a", "ops/called"),
  calls("ops/called", "deep"),
  calls("deep"),
  { ...calls("ops/prompt"), driver: "inference" as const },
  calls("rules/caller", "ops/a"),
  calls("rules/far", "rules/caller"),
];

const offered = () => offeredFrom("ops/a", new Map(tasks.map(task => [task.taskId, task])));

test("every other task is offered under its set, prompt tasks too", () => {
  expect(offered().map(({ target, title, line, writes }) => [target, title, line, writes])).toEqual([
    ["deep", "deep", "TypeScript task", false],
    ["ops/called", "called", "TypeScript task", false],
    ["ops/prompt", "prompt", "Prompt task", false],
    ["rules/caller", "caller", "TypeScript task", false],
    ["rules/far", "far", "TypeScript task", false],
  ]);
  expect(pickerSets(offered(), []).map(({ name }) => name)).toEqual(["ops", "rules", "unsorted"]);
});

test("a task that is granted this one calls it, one that only reaches it can, one it reaches cannot", () => {
  expect(Object.fromEntries(offered().map(({ target, off }) => [target, off]))).toEqual({
    "ops/called": "Would call itself",
    deep: "Would call itself",
    "ops/prompt": undefined,
    "rules/caller": "Already calls it",
    "rules/far": undefined,
  });
});
