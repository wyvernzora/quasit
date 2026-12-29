import { expect, test } from "vitest";

import { reads } from "../../src/reads/poll-state.js";
import { newWorkflowHash, route, taskHash, type TaskTab } from "../../src/routes/hashes.js";
import { pageParts, testedTask } from "../../src/task/parts.js";
import type { TaskEntry } from "../../src/tasks/entries.js";
import { taskAt } from "../support/fake-tasks.js";

const tabs: readonly TaskTab[] = ["overview", "code", "test", "runs", "workflows", "history"];
const parts = (tab: TaskTab | undefined, unloaded: boolean) =>
  pageParts({ view: "tasks", task: "a", ...(tab && { tab }) }, unloaded, true);

test("the page of a task that does not load is its Code tab, asking for no runs, whatever the address says", () => {
  for (const tab of tabs) {
    const { runs, ...rest } = parts(tab, true);
    expect(rest).toEqual({ tab: "code", address: undefined });
    expect(reads(runs.ms, runs.active)).toBe(false);
  }
});

test("a task's page shows the tab the address names, and reads its runs once but on the interval in their tab", () => {
  expect(tabs.map(tab => parts(tab, false).tab)).toEqual(tabs);
  expect(parts(undefined, false)).toEqual({
    ...{ tab: "overview", runs: { ms: 0, active: true }, address: undefined },
  });
  expect(parts("runs", false).runs).toEqual({ ms: 3000, active: true });
});

test("a task repaired at an address without a tab stays on the Code tab, where the person repairs it", () => {
  const { address } = pageParts(route(taskHash("ops/a")), true, true);
  expect(address).toBe("#tasks/ops%2Fa/code");
  expect(pageParts(route(address ?? ""), false, true).tab).toBe("code");
});

test("a workflow's address that names a task that does not load stays, though the task's page is still mounted", () => {
  const at = route(newWorkflowHash(undefined, "ops/a"));
  expect(at.task).toBe("ops/a");
  expect(pageParts(at, true, false).address).toBeUndefined();
});

test("the test panel is for the task shown, and while that does not load for the one last loaded, if any", () => {
  const before = taskAt("tasks/a");
  const now = { ...before, description: "Repaired" };
  const broken: TaskEntry = { name: "a", path: "tasks/a", description: "Invalid YAML", tools: [] };
  expect(testedTask(now, before)).toBe(now);
  expect(testedTask(broken, before)).toBe(before);
  expect(testedTask(broken, undefined)).toBeUndefined();
});
