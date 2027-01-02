import { expect, test, vi } from "vitest";

import { usePoll } from "../../../src/reads/hooks.js";
import { RunWatch } from "../../../src/task/test-panel/run-watch.js";
import { markup } from "../../support/markup.js";
import { toldRun } from "../../support/told-runs.js";

vi.mock("../../../src/reads/hooks.js", () => ({ usePoll: vi.fn() }));

test.each([
  ["unavailable", true],
  ["damaged", false],
] as const)("a test that has ended and whose tasks are told as %s is read again: %s", (reason, isRead) => {
  const data = toldRun({}, { selection: { state: "unproven", reason } });
  vi.mocked(usePoll).mockReturnValue({ key: "r1", data, reload: vi.fn() });
  markup(RunWatch, { runId: "r1", shown: true, onAnswer: vi.fn(), onFailure: vi.fn() });
  expect(vi.mocked(usePoll).mock.lastCall?.[2]).toBe(isRead);
});
