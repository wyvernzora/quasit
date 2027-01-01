import type { PollFacts } from "../../triggers/progress/outcome.js";
import { type Progress, sameEvidence } from "../../triggers/progress/stream.js";
import type { Guard } from "../saved/operations/guard.js";

import type { Attempt } from "./attempt.js";
import { type LivePoll, streamOf } from "./live.js";
import type { LockedPoll } from "./locked.js";

/** Whether the counts of the workflow are those that the poll was reserved under. */
const isSameWorkflow = (guard: Guard, attempt: Attempt) =>
  !guard.isRetired && guard.action === attempt.action && (attempt.timer === null || guard.timer === attempt.timer);

/** Whether the workflow would poll the same now and go on from the same progress. */
function isSamePoll(attempt: Attempt, live: LivePoll, saved: Progress | undefined) {
  return (
    live.binding === attempt.binding &&
    (attempt.timer === null || live.enabled) &&
    saved?.revision === BigInt(attempt.cursor) &&
    sameEvidence(saved.stream, streamOf(live, attempt.workflowId))
  );
}

/** What was recorded before the result was. An activation that changes nothing of the workflow is nothing. */
export function winnerOf(
  { guard, attempt }: LockedPoll,
  live: LivePoll | undefined,
  saved: Progress | undefined,
): PollFacts["winner"] {
  if (attempt.isStopped) {
    return "stop";
  }
  return live && isSameWorkflow(guard, attempt) && isSamePoll(attempt, live, saved) ? undefined : "replacement";
}
