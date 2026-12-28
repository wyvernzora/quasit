import { expect, test } from "vitest";

import type { RunSummary } from "../../src/api/client.js";
import { anyRun } from "../../src/runs/query.js";
import { taskRunCount } from "../../src/runs/use-list.js";

const run = (runId: string): RunSummary => ({
  runId,
  task: "s/route",
  startedAt: 0,
  status: "succeeded",
  origin: "request",
});

test("a task's tab counts the list's runs only when they are all of the task's runs", () => {
  const filters = { ...anyRun, task: "s/route" };
  const runs = [run("a"), run("b")];
  expect(taskRunCount({ runs, next: undefined }, filters, "s/route")).toBe(2);
  expect(taskRunCount({ runs, next: "cursor" }, filters, "s/route")).toBeUndefined();
  expect(taskRunCount({ runs: undefined, next: undefined }, filters, "s/route")).toBeUndefined();
  // Narrowed by the tab's filters, the list holds only some of the task's runs.
  expect(taskRunCount({ runs, next: undefined }, { ...filters, status: "failed" }, "s/route")).toBeUndefined();
});
