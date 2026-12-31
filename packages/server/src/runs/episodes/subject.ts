import { safeFailure } from "../../durable/safe-failure.js";
import { type FailureSubject, storeFailure, storeRecovery } from "../../store/notices/events.js";
import type { Queryable } from "../../store/queryable.js";

/** What one attempt to start a workflow's run came to, each part of it reported by itself. */
export type TriggerOutcome =
  | { readonly kind: "source_failed" | "target_refused"; readonly failure: unknown }
  | { readonly kind: "source_succeeded" | "target_admitted" | "busy" | "interrupted" | "stopped" };

/**
 * Store that the subject fails, in the caller's transaction. Returns the event of a new episode, or undefined if the
 * subject fails already. Of `failure`, which may be anything that was thrown, only a code of a closed list is kept.
 */
export async function recordFailure(session: Queryable, subject: FailureSubject, failure: unknown) {
  return storeFailure(session, subject, safeFailure(failure).code);
}

/**
 * Store what an outcome says of the workflow's source or of its target, never of both. An attempt that was busy,
 * interrupted or stopped says nothing of either. Returns the event of a new episode, if one began.
 */
export async function recordTriggerOutcome(session: Queryable, workflowId: string, outcome: TriggerOutcome) {
  const source = { kind: "source_failure", id: workflowId } as const;
  const target = { kind: "target_refusal", id: workflowId } as const;
  switch (outcome.kind) {
    case "source_failed":
      return recordFailure(session, source, outcome.failure);
    case "target_refused":
      return recordFailure(session, target, outcome.failure);
    case "source_succeeded":
      await storeRecovery(session, source);
      return undefined;
    case "target_admitted":
      await storeRecovery(session, target);
      return undefined;
    default:
      return undefined;
  }
}
