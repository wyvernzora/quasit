import { expect, test } from "vitest";

import { brokenCases } from "../../../src/review/broken-cases/remove.js";

/** A review whose check found a fault in the one case of the draft. */
const reviewOf = (targetId: string | null) =>
  ({
    review: { targetId, snapshotId: "d1" },
    examined: { state: "unfinished", report: { cases: [{ caseId: "k1", findings: [{}], omittedFindings: 0 }] } },
  }) as unknown as Parameters<typeof brokenCases>[0];

const draft = { snapshotId: "d1", tasks: new Map(), cases: [{ caseId: "k1" }] } as unknown as Parameters<
  typeof brokenCases
>[1];

test("offers to remove a case from the draft only in the draft's own review", () => {
  expect(brokenCases(reviewOf(null), draft)).toHaveLength(1);
  expect(brokenCases(reviewOf("a0"), draft)).toEqual([]);
});
