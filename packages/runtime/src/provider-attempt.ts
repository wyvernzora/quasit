import type { Usage } from "@earendil-works/pi-ai";

import { codes, type Invocation, QuasitError } from "@quasit/core";

import type { Budget } from "./budget.js";
import { attemptUsage } from "./usage.js";

/** Pi can synthesize an error message even when request preparation failed before dispatch. */
export function providerAttempt(invocation: Invocation, budget: Budget) {
  let sent = false;
  return {
    reserve() {
      try {
        invocation.reserveModelRequest?.();
        invocation.signal.throwIfAborted();
        sent = true;
      } catch (error) {
        budget.fail(error instanceof QuasitError ? error : new QuasitError(codes.limit, "Model request denied"));
        budget.checkFailure();
      }
    },
    report(raw: Usage) {
      if (!sent) return;
      sent = false;
      const usage = attemptUsage(raw);
      if (usage) invocation.emit({ type: "usage", usage });
    },
  };
}
