import type { CaseVersion } from "@quasit/api/internal";

import { failedPrecondition, inTurn, isOutrun } from "../../draft/save.js";
import { writeFailure } from "../../draft/words.js";
import { saveEdits } from "../../saved/command.js";
import { draft, type Members } from "../../saved/members.js";
import { isDraftShown } from "../../saved/pending.js";
import { refreshWorkspace } from "../../saved/workspace.js";
import { fromTitle } from "../flight/use-focus.js";
import { look, reviewAnew } from "../opened/follow.js";
import { openReviewNow, type ReviewOpen } from "../opened/store.js";

/** The command that removes them. */
export const removeAction = "review/cases";

/** The most edits that the server takes in one save. The review of what is left has the rest. */
const mostAtOnce = 200;

const outrun = "Something was changed meanwhile or could not be read, so nothing was removed. Review the draft again.";

/**
 * The cases in which the check found a fault, as the draft has them. There are none once the review is over or the draft
 * is another one than it is of, as they can have been put right since.
 */
export function brokenCases(
  { review, examined, refusal }: ReviewOpen,
  members: Members | undefined,
): readonly CaseVersion[] {
  const report = examined?.state === "unfinished" ? examined.report : undefined;
  if (!report || review.targetId !== null || refusal?.needsReview || members?.snapshotId !== review.snapshotId) {
    return [];
  }
  const found = report.cases.filter(({ findings, omittedFindings }) => findings.length + omittedFindings > 0);
  const broken = new Set(found.map(({ caseId }) => caseId));
  return members.cases.filter(({ caseId }) => broken.has(caseId)).slice(0, mostAtOnce);
}

/** Whether each has its fault still: the server holds a removal to the case and its task, not to what the fault is from. */
async function areStillBroken(cases: readonly CaseVersion[]) {
  // It can take long, so the draft is read after it.
  await look();
  await refreshWorkspace();
  const isShown = await isDraftShown();
  const review = openReviewNow();
  if (!isShown || review?.look !== "done") {
    return false;
  }
  const broken = new Set(brokenCases(review, draft.snapshot().value).map(({ versionId }) => versionId));
  return cases.every(({ versionId }) => broken.has(versionId));
}

/** Remove these cases from the draft, all or none, and review what is left. Answers why none was removed. */
export async function removeCases(cases: readonly CaseVersion[]): Promise<string | undefined> {
  const settled = await inTurn(removeAction, async () =>
    (await areStillBroken(cases))
      ? saveEdits(removeAction, {
          edits: cases.map(({ caseId }) => ({ op: "deleteCase", caseId, confirm: true })),
          versions: cases.map(({ caseId, versionId }) => ({ caseId, versionId })),
        })
      : "outrun",
  );
  if (settled === "outrun") {
    return outrun;
  }
  if (settled?.state === "completed") {
    fromTitle(reviewAnew)();
  }
  if (settled?.state !== "refused") {
    return undefined;
  }
  const { error } = settled;
  return isOutrun(error) || failedPrecondition(error) === "codeSeq" ? outrun : writeFailure(error);
}
