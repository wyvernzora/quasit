import { expect, test } from "vitest";

import type { RunSummary } from "../src/api.js";
import { showsCommit, startedByText } from "../src/run-rows.js";

const run = (extra: Partial<RunSummary> = {}): RunSummary => ({
  runId: "r-1",
  task: "t",
  startedAt: 0,
  status: "succeeded",
  ...extra,
});

test("a run was started by its workflow, as a test, or by hand", () => {
  expect(startedByText(run({ workflow: { id: "w-1", name: "nightly" } }))).toBe("nightly");
  expect(startedByText(run({ workflow: { id: "w-1", name: "nightly" }, test: true }))).toBe("nightly");
  expect(startedByText(run({ test: true }))).toBe("Test");
  expect(startedByText(run())).toBe("By hand");
});

test("the commit column shows when any run names a commit", () => {
  expect(showsCommit([run(), run({ commit: "abc" })])).toBe(true);
  expect(showsCommit([run(), run()])).toBe(false);
  expect(showsCommit([])).toBe(false);
});
