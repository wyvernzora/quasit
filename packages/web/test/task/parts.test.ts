import { expect, test } from "vitest";

import { reads } from "../../src/reads/poll-state.js";
import type { TaskTab } from "../../src/routes/hashes.js";
import { pageParts, testedTask } from "../../src/task/parts.js";
import type { TaskEntry } from "../../src/tasks/entries.js";
import { taskAt } from "../support/fake-tasks.js";

const tabs: readonly TaskTab[] = ["overview", "code", "runs", "workflows", "history"];
const parts = (tab: TaskTab | undefined, unloaded: boolean) =>
  pageParts({ view: "tasks", task: "a", ...(tab && { tab }) }, unloaded, true);

test("the page of a directory whose task does not load is its Code tab, asking nothing by name, whatever the address says", () => {
  for (const tab of tabs) {
    const { runs, ...rest } = parts(tab, true);
    expect(rest).toEqual({ tab: "code" });
    expect(reads(runs.ms, runs.active)).toBe(false);
  }
});

test("a task's page shows the tab the address names, and reads its runs once but on the interval in their tab", () => {
  expect(tabs.map(tab => parts(tab, false).tab)).toEqual(tabs);
  expect(parts(undefined, false)).toEqual({ tab: "overview", runs: { ms: 0, active: true } });
  expect(parts("runs", false).runs).toEqual({ ms: 3000, active: true });
});

test("the test panel is for the task shown, and while that does not load for the one last loaded, if any", () => {
  const before = taskAt("tasks/a");
  const now = { ...before, description: "Repaired" };
  const directory: TaskEntry = { name: "~a", path: "tasks/a", description: "Invalid YAML", tools: [] };
  expect(testedTask(now, before)).toBe(now);
  expect(testedTask(directory, before)).toBe(before);
  expect(testedTask(directory, undefined)).toBeUndefined();
  // A task listed without a path can have another directory's path for its name, and so its page.
  expect(testedTask(directory, { ...before, path: undefined, unlisted: "cases" } as TaskEntry)).toBeUndefined();
});
