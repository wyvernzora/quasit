import type { Conversation } from "@quasit/runtime";

import type { Metrics } from "./metrics.js";

/**
 * Delay disposal until the runtime restores its turn state. A cancelled RPC
 * can finish before the underlying prompt settles, even during shutdown.
 */
export function deferDisposal(conversation: Conversation, metrics: Metrics): Conversation {
  let running = false;
  let closed = false;

  function dispose() {
    try {
      conversation.dispose();
    } catch {
      metrics.stats.cleanupFailures++;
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
