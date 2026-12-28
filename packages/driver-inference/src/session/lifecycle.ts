import { codes, QuasitError } from "@quasit/core";

import type { Tool } from "../driver/contract.js";
import type { Limits } from "../driver/limits.js";
import type { Metrics } from "../driver/metrics.js";
import type { Conversation } from "../driver/runtime.js";

export interface SessionBinding {
  conversation: Conversation;
  tools: Tool[];
  metrics: Metrics;
  limits: Limits;
  idleMs: number;
  release: () => void;
}

export interface SessionState extends SessionBinding {
  callbacks: Map<string, Tool["execute"]>;
  closed: PromiseWithResolvers<undefined>;
  closing: boolean;
  active: AbortController | undefined;
  idle: ReturnType<typeof setTimeout> | undefined;
}

export function armIdleTimer(state: SessionState) {
  return setTimeout(() => {
    state.metrics.stats.expired++;
    void closeSession(state);
  }, state.idleMs).unref();
}

export function dispose(state: SessionState) {
  const { conversation, metrics, release, closed } = state;
  try {
    conversation.dispose();
  } catch {
    metrics.stats.cleanupFailures++;
  }
  metrics.stats.closed++;
  release();
  closed.resolve(undefined);
}

export function closeSession(state: SessionState) {
  if (!state.closing) {
    state.closing = true;
    clearTimeout(state.idle);
    if (state.active) {
      state.active.abort(new QuasitError(codes.cancelled, "Session closed"));
    } else {
      dispose(state);
    }
  }
  return state.closed.promise;
}
