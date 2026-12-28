import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";

import { codes, QuasitError } from "@quasit/core";

import { isActive, type Listeners } from "./listeners.js";

export function onSessionEvent(listeners: Listeners, event: AgentSessionEvent) {
  const { turn, observer } = listeners;
  const { update } = turn;
  if (!isActive(listeners)) {
    return;
  }
  if (event.type === "auto_retry_start" || event.type === "summarization_retry_attempt_start") {
    update({ type: "retry", reason: "provider" });
  }
  if (event.type === "compaction_end") {
    observer.setCompacting(false);
  }
  if (event.type === "compaction_start") {
    beginCompaction(listeners);
  }
}

// Pi invokes listeners synchronously. Abort through the turn's normal
// failure path without throwing back into its compaction lifecycle.
function beginCompaction(listeners: Listeners) {
  const { turn, budget, observer } = listeners;
  try {
    turn.checkDeadline();
    budget.requireTurn();
  } catch (error) {
    if (isActive(listeners)) {
      budget.fail(error instanceof QuasitError ? error : new QuasitError(codes.internal, "Compaction failed"));
    }
    return;
  }
  const { update } = turn;
  observer.setCompacting(true);
  update({ type: "retry", reason: "compaction" });
}
