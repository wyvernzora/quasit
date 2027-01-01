import { safeFailure } from "../../durable/safe-failure.js";
import { type FailureEvent, type FailureSubject, storeFailure, storeRecovery } from "../../store/notices/events.js";
import type { Queryable } from "../../store/queryable.js";
import type { EpisodeTransition, PollDecision } from "../../triggers/progress/outcome.js";

/**
 * Store that the subject fails, in the caller's transaction. Returns the event of a new episode, or undefined if the
 * subject fails already. Of `failure`, which may be anything that was thrown, only a code of a closed list is kept.
 */
export async function recordFailure(session: Queryable, subject: FailureSubject, failure: unknown) {
  return storeFailure(session, subject, safeFailure(failure).code);
}

/**
 * Store what was decided of the workflow's source and of its target, in the caller's transaction. Returns the events
 * of the episodes that began.
 *
 * A start by a schedule has no source, so it preserves `sourceFailure`. Its admission clears `targetRefusal`, and its
 * refusal enters it.
 */
export async function recordTransitions(
  session: Queryable,
  workflowId: string,
  { sourceFailure, targetRefusal }: Pick<PollDecision, "sourceFailure" | "targetRefusal">,
): Promise<FailureEvent[]> {
  const source = await applyTransition(session, { kind: "source_failure", id: workflowId }, sourceFailure);
  const target = await applyTransition(session, { kind: "target_refusal", id: workflowId }, targetRefusal);
  return [source, target].filter(event => event !== undefined);
}

async function applyTransition(session: Queryable, subject: FailureSubject, transition: EpisodeTransition) {
  if (transition.kind === "enter") {
    return storeFailure(session, subject, transition.error);
  }
  if (transition.kind === "clear") {
    await storeRecovery(session, subject);
  }
  return undefined;
}
