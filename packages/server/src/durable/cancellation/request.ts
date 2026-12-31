import { type CancellationIntent, requestCancellation } from "../../store/cancellation/store.js";
import type { Sessions } from "../changes/transaction.js";

import { lockedStatus, unfinishedStatuses } from "./run-row.js";
import { decide } from "./transaction.js";

export interface Asking {
  readonly runId: string;
  /** Who asks. The caller has made sure that it is they. */
  readonly actor: string;
  /** Ends the wait. */
  readonly signal: AbortSignal;
}

export type Asked =
  /** The run's one intent, that of whoever asked first. Until it is confirmed it says nothing of the run. */
  | { readonly kind: "recorded"; readonly intent: CancellationIntent }
  /** The run had ended before anybody asked. */
  | { readonly kind: "ended" }
  /** This application has no such run. */
  | { readonly kind: "unknown" };

/**
 * Commit that somebody asks for the run to be cancelled, which stops nothing yet. Any process may, whether or not it
 * executes the run. Nothing was recorded if this fails, unless with an `UnknownCommitError`, after which only asking
 * again tells.
 */
export function askToCancel(sessions: Sessions, { runId, actor, signal }: Asking): Promise<Asked> {
  return decide(sessions, {
    signal,
    work: async session => {
      const status = await lockedStatus(session, runId);
      if (status === undefined) {
        return { kind: "unknown" };
      }
      const ended = !unfinishedStatuses.includes(status);
      const intent = await requestCancellation(session, { runId, actor, ended });
      return intent ? { kind: "recorded", intent } : { kind: "ended" };
    },
  });
}
