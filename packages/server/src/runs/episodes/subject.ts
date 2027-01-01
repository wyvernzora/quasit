import { codes, QuasitError } from "@quasit/core";

import { safeFailure } from "../../durable/safe-failure.js";
import {
  type FailureEvent,
  type FailureSubject,
  storeFailure,
  storeRecovery,
  type SubjectFailure,
  type WorkflowFacts,
} from "../../store/notices/events.js";
import type { Queryable } from "../../store/queryable.js";
import type { EpisodeTransition, PollDecision } from "../../triggers/progress/outcome.js";

/**
 * Store that the subject fails, in the caller's transaction. Returns the event of a new episode, or undefined if the
 * subject fails already. Of `failure`, which may be anything that was thrown, only a code of a closed list is kept.
 */
export async function recordFailure(session: Queryable, subject: SubjectFailure, failure: unknown) {
  return storeFailure(session, subject, safeFailure(failure).code);
}

/**
 * Store what was decided of the workflow's source and of its target, in the caller's transaction. Returns the events
 * of the episodes that began. The facts are those of the settings that it was decided under. Without them only a
 * decision that begins no episode is taken.
 *
 * A start by a schedule has no source, so it preserves `sourceFailure`. Its admission clears `targetRefusal`, and its
 * refusal enters it.
 */
export async function recordTransitions(
  session: Queryable,
  workflowId: string,
  { sourceFailure, targetRefusal }: Pick<PollDecision, "sourceFailure" | "targetRefusal">,
  facts: WorkflowFacts | undefined,
): Promise<FailureEvent[]> {
  const { source } = facts ?? {};
  const ofSource = { kind: "source_failure", id: workflowId } as const;
  const ofTarget = { kind: "target_refusal", id: workflowId } as const;
  const events = [
    await applyTransition(session, ofSource, sourceFailure, facts && source && { ...ofSource, ...facts, source }),
    await applyTransition(session, ofTarget, targetRefusal, facts && { ...ofTarget, ...facts }),
  ];
  return events.filter(event => event !== undefined);
}

async function applyTransition(
  session: Queryable,
  subject: FailureSubject,
  transition: EpisodeTransition,
  failure: SubjectFailure | undefined,
) {
  if (transition.kind === "enter") {
    if (!failure) {
      throw new QuasitError(codes.internal, "Nothing is known of what failed");
    }
    return storeFailure(session, failure, transition.error);
  }
  if (transition.kind === "clear") {
    await storeRecovery(session, subject);
  }
  return undefined;
}
