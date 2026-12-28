import { codes } from "@quasit/core";

import type { Polled } from "./poll.js";
import { named, replaced, type TickContext } from "./run.js";
import type { PolledTrigger } from "./server-trigger.js";

/** How a tick learns that its trigger stopped, and what it does then: log that its poll is cancelled. */
export function stopChecks(trigger: PolledTrigger, signal: AbortSignal, log: TickContext["log"]) {
  // Functions, because the signal can abort during any await of a tick.
  const closing = () => signal.aborted;
  const replacing = () => signal.reason === replaced;
  const cancelled = () => {
    log({ level: "info", msg: "poll cancelled", ...named(trigger) });
    return "cancelled" as const;
  };
  return { closing, replacing, cancelled };
}

/** Whether the poll failed only because stopping the trigger cancelled it. */
export function cancelledByStop(polled: Polled, closing: () => boolean) {
  return "error" in polled && polled.error === codes.cancelled && closing();
}
