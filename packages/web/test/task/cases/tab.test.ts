import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { markup, textOf } from "../../support/markup.js";
import { refusal, savedApi, workspaceOf } from "../../support/saved-api.js";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a task without a case still tells what is not known of its cases", async () => {
  savedApi({
    "/v2/workspace": () => Response.json(workspaceOf()),
    "/v2/runs": () => refusal(503),
    "/v2/draft/saves": () => refusal(503),
    "/v2/receipts/lookup": () => refusal(503),
  });
  const { startRun } = await import("../../../src/saved/command.js");
  const { saveToDraft } = await import("../../../src/draft/save.js");
  const { startAction } = await import("../../../src/cases/tests.js");
  const { saveAction } = await import("../../../src/cases/edits.js");
  const { TaskCases } = await import("../../../src/task/cases/tab.js");
  void startRun(startAction("t1"), { kind: "task", taskId: "t1", input: {} });
  void saveToDraft(saveAction("t1"), { edits: [], versions: [], reads: [], absentNames: [] });
  await vi.runAllTimersAsync();
  const shown = textOf(markup(TaskCases, { taskId: "t1", cases: [] }));
  expect(shown).toContain("It is not known whether the test was started.");
  expect(shown).toContain("It is not known whether the change to the cases of this task was saved.");
  expect(shown).toContain("No saved cases");
});
