import type { TestResult as WireTestResult } from "@quasit/api/internal";

import type { TestResult } from "../../../saved/tested/result.js";

export function wireTestResult(result: Exclude<TestResult, { readonly failure: string }>): WireTestResult {
  if (result.state === "exploratory") {
    return { state: "exploratory" };
  }
  const { selectors, case: one, verdict } = result;
  if (verdict.outcome === "pending") {
    return { state: "pending" };
  }
  const { id: caseId, version: versionId } = one.selected;
  return {
    ...{ state: "judged", caseId, versionId, snapshotId: selectors.snapshot.id, verdict: verdict.outcome },
    ...("reason" in verdict && { reason: verdict.reason }),
    calls: verdict.calls.map(({ path, target: name, mode, isMissed: missed }) => ({ path, name, mode, missed })),
  };
}
