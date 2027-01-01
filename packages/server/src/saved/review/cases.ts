import type { SavedMembers } from "../save/membership.js";

import type { PassedCase } from "./form.js";
import type { CaseResult, Reviewing } from "./reviewing.js";
import type { StoredReview } from "./stored.js";

/** A case that has to pass, and how it ended. */
export interface SelectedCase {
  readonly caseId: string;
  readonly versionId: string;
  /** `unknown` if there is no result of exactly this case in this candidate and context. */
  readonly outcome: CaseResult["outcome"] | "unknown";
  readonly resultId: string | null;
}

/** What is stored of the cases that the review asks for. Nothing is executed for it. */
export async function selectedCases(
  { caseResults }: Pick<Reviewing, "caseResults">,
  { id: reviewId, snapshotId, contextId, caseIds }: StoredReview,
  { cases }: Pick<SavedMembers, "cases">,
): Promise<readonly SelectedCase[]> {
  const results = caseIds.length > 0 ? await caseResults({ reviewId, snapshotId, caseIds }) : [];
  const versions = new Map(cases.map(({ id, version }) => [id, version]));
  return caseIds.map(caseId => {
    const versionId = versions.get(caseId) ?? "";
    const found = results.find(
      result =>
        result.caseId === caseId &&
        result.versionId === versionId &&
        result.snapshotId === snapshotId &&
        result.contextId === contextId,
    );
    return { caseId, versionId, outcome: found?.outcome ?? "unknown", resultId: found?.resultId ?? null };
  });
}

export const passedCases = (cases: readonly SelectedCase[]): PassedCase[] =>
  cases.flatMap(({ caseId, versionId, outcome, resultId }) =>
    outcome === "passed" && resultId !== null ? [{ caseId, versionId, resultId }] : [],
  );
