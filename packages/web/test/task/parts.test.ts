import { expect, test } from "vitest";

import { reads } from "../../src/reads/poll-state.js";
import type { TaskTab } from "../../src/routes/hashes.js";
import { pageParts } from "../../src/task/parts.js";

const tabs: readonly TaskTab[] = ["overview", "code", "runs", "workflows", "history"];
const parts = (tab: TaskTab | undefined, unread: boolean) =>
  pageParts({ view: "tasks", task: "a", ...(tab && { tab }) }, unread, true);

test("the page of a manifest that was not read is its Code tab, asking nothing by name, whatever the address says", () => {
  for (const tab of tabs) {
    const { runs, ...rest } = parts(tab, true);
    expect(rest).toEqual({ tab: "code", tests: false });
    expect(reads(runs.ms, runs.active)).toBe(false);
  }
});

test("a task's page shows the tab the address names, and reads its runs once but on the interval in their tab", () => {
  expect(tabs.map(tab => parts(tab, false).tab)).toEqual(tabs);
  expect(parts(undefined, false)).toEqual({ tab: "overview", tests: true, runs: { ms: 0, active: true } });
  expect(parts("runs", false).runs).toEqual({ ms: 3000, active: true });
});
