import { expect, test } from "vitest";

import type { SavedCheckReport } from "@quasit/api/internal";

import { foundText } from "../../../src/task/test-panel/obstacles.js";

test("a check that finds a fault in a case alone says it, and sends nobody to the problems of the task", () => {
  const findings = [
    { code: "schema_mismatch", message: "This is not what the task gives", field: "expectedOutputText" },
  ];
  const report: SavedCheckReport = {
    tasks: [],
    cases: [{ caseId: "c1", findings, omittedFindings: 0 }],
    workspace: { findings: [], omittedFindings: 0 },
  };
  expect(foundText(report, "t1", { tasks: new Map(), connections: undefined, builtins: undefined })).toBe(
    "Nothing was started, since the check does not let this test pass. Expected output: This is not what the task gives.",
  );
});
