import type { CaseVersion } from "@quasit/api/internal";

import { type RanCases, runCases } from "../../cases/tests.js";
import type { useSay } from "../../controls/toast.js";
import type { Members } from "../../saved/members.js";
import { ranText } from "../../task/cases/words.js";

/** Run cases of a candidate task after task, for as long as it is the Draft, and say how many passed. */
export async function runReviewed(
  cases: readonly CaseVersion[],
  candidate: Members,
  say: ReturnType<typeof useSay>,
): Promise<void> {
  const ran: RanCases[] = [];
  for (const [taskId, own] of Map.groupBy(cases, one => one.taskId)) {
    ran.push(await runCases(taskId, own, candidate.snapshotId));
  }
  const tests = ran.flatMap(each => each.tests);
  const refusals = ran.flatMap(each => each.refusals);
  say(ranText(cases, { tests, refusals }, candidate), "info");
}
