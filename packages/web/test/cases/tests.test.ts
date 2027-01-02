import { expect, test, vi } from "vitest";

import { runCases } from "../../src/cases/tests.js";
import { startWanted } from "../../src/task/test-panel/start.js";

vi.mock(import("../../src/task/test-panel/start.js"), async actual => ({
  ...(await actual()),
  startWanted: vi.fn(() => Promise.resolve({ refusal: "Asked for" })),
}));

test("a case of a draft that is another one by now is refused before anything that is typed elsewhere is saved", async () => {
  const cases = [{ caseId: "c1", versionId: "v1", taskId: "t1", name: "a letter" }];
  const refusals = ["Nothing was started, since the draft is another one by now."];
  expect(await runCases("t1", cases, "s1")).toEqual({ tests: [], refusals });
  expect(startWanted).not.toHaveBeenCalled();
});
