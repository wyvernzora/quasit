import type { Usage } from "@earendil-works/pi-ai";

import { codes, type Invocation, QuasitError } from "@quasit/core";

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
    report(raw?: Usage) {
      if (!sent || reported) {
        return;
      }
      reported = true;
      invocation.emit({ type: "usage", usage: attemptUsage(raw) });
    },
  };
}
