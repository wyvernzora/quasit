import type { Conversation } from "@quasit/runtime";

import type { Metrics } from "./metrics.js";

// The RPC can end as soon as cancellation is signalled. Pi still needs its
// session until the runtime's own promise finishes restoring turn state.
export function deferDisposal(conversation: Conversation, metrics: Metrics): Conversation {
  let running = false;
  let closed = false;

  function dispose() {
    try {
      conversation.dispose();
    } catch {
      metrics.cleanupFailures++;
    }
  }

  return {
    async prompt(turn) {
      running = true;
      try {
        return await conversation.prompt(turn);
      } finally {
        running = false;
        if (closed) dispose();
      }
    },
    dispose() {
      if (closed) return;
      closed = true;
      if (!running) dispose();
    },
  };
}
