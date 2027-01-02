import type { ReviewView } from "@quasit/api/internal";

import { useCaseTests } from "../../cases/tests.js";
import { resultWords } from "../../cases/verdict.js";
import { draft, type Members } from "../../saved/members.js";
import { casesOf } from "../../task/cases/listed.js";
import type { ChangedRow } from "../changed-tasks.js";

/** The server lets a candidate be read only while it is the Draft, so the last one is held here. */
let held: Members | undefined;

/** What a candidate has, also once the Draft is another one, or nothing if it was not read by then. */
function useCandidate(snapshotId: string) {
  const now = draft.useSnapshot().value;
  if (now?.snapshotId === snapshotId) {
    held = now;
  }
  return held?.snapshotId === snapshotId ? held : undefined;
}

/** The cases that a candidate has of these tasks, task after task. */
export const reviewedCases = (rows: readonly Pick<ChangedRow, "taskId">[], candidate: Pick<Members, "cases">) =>
  rows.flatMap(({ taskId }) => casesOf(taskId, candidate.cases));

/** The cases that a candidate has of the tasks that it changes, and whether any is known to fail on it. */
export function useReviewCases({ snapshotId }: Pick<ReviewView["review"], "snapshotId">, rows: readonly ChangedRow[]) {
  const candidate = useCandidate(snapshotId);
  const tests = useCaseTests();
  const cases = candidate && reviewedCases(rows, candidate);
  const isFailing = cases?.some(one => resultWords(tests.get(one.caseId), candidate).status === "failed") ?? false;
  return { candidate, cases, isFailing };
}
