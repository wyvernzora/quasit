import type { Usage } from "@earendil-works/pi-ai";

import { chargedTokens, codes, type Invocation, QuasitError } from "@quasit/core";

import type { Budget } from "../turn/budget.js";
import { attemptUsage } from "../turn/usage.js";

/** Pi can synthesize an error message even when request preparation failed before dispatch. */
export function providerAttempt(
  invocation: Pick<Invocation, "signal" | "reserveModelRequest" | "emit">,
  budget: Budget,
) {
  let sent = false;
  let reported = false;
  return {
    /** Whether the request was let through to the provider. */
    get sent() {
      return sent;
    },
    reserve() {
      invocation.signal.throwIfAborted();
      try {
        invocation.reserveModelRequest?.();
        invocation.signal.throwIfAborted();
        sent = true;
      } catch (error) {
        budget.fail(error instanceof QuasitError ? error : new QuasitError(codes.limit, "Model request denied"));
        budget.checkFailure();
      }
    },
    /** `onTokens` hears the tokens if all of them are known. */
    report(raw?: Partial<Usage>, onTokens?: (tokens: number) => void) {
      if (!sent || reported) {
        return;
      }
      reported = true;
      const usage = attemptUsage(raw);
      const tokens = chargedTokens(usage);
      try {
        // Before the event, which throws once the run's own limit is passed. Pi puts zeros where a provider told nothing.
        if (usage.complete && tokens > 0) {
          onTokens?.(tokens);
        }
      } finally {
        invocation.emit({ type: "usage", usage });
      }
    },
  };
}
