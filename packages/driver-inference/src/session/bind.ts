import { addAbortListener } from "node:events";

import { codes, QuasitError } from "@quasit/core";

import type { Session, Tool, Prompt } from "../driver/contract.js";
import type { Limits } from "../driver/limits.js";
import type { Metrics } from "../driver/metrics.js";
import type { Conversation } from "../driver/runtime.js";

import { runPrompt } from "./prompt.js";

/** Dispose exactly once, after Pi has restored its hooks. Only idle sessions expire. */
export function bindSession(
  conversation: Conversation,
  tools: Tool[],
  metrics: Metrics,
  limits: Limits,
  idleMs: number,
  release: () => void,
): Session {
  const { stats } = metrics;
  const callbacks = new Map(tools.map(tool => [tool.name, tool.execute]));
  const closed = Promise.withResolvers<undefined>();
  let closing = false;
  let active: AbortController | undefined;
  let idle = arm();

  function arm() {
    return setTimeout(() => {
      stats.expired++;
      void close();
    }, idleMs).unref();
  }

  function dispose() {
    try {
      conversation.dispose();
    } catch {
      stats.cleanupFailures++;
    }
    stats.closed++;
    release();
    closed.resolve(undefined);
  }

  function close() {
    if (!closing) {
      closing = true;
      clearTimeout(idle);
      if (active) active.abort(new QuasitError(codes.cancelled, "Session closed"));
      else dispose();
    }
    return closed.promise;
  }

  async function execute(input: Prompt, controller: AbortController) {
    const scope = new AbortController();
    const toolSignal = AbortSignal.any([controller.signal, scope.signal]);
    try {
      return await runPrompt(conversation, callbacks, metrics, limits.timeoutMs, controller, toolSignal, input);
    } catch (error) {
      closing = true;
      throw error;
    } finally {
      active = undefined;
      if (closing) dispose();
      else idle = arm();
      // Cleanup handlers can call close(). The completed result must survive that call.
      scope.abort();
    }
  }

  return {
    close,
    async prompt(input) {
      if (closing) throw new QuasitError(codes.closed, "Session closed");
      if (active) throw new QuasitError(codes.busy, "Session already has an active turn");
      clearTimeout(idle);
      active = new AbortController();
      const { signal } = active;
      // A provider may acknowledge cancellation late. Retain the slot until execute settles.
      const interrupted = Promise.withResolvers<never>();
      const listener = addAbortListener(signal, () => {
        closing = true;
        interrupted.reject(signal.reason);
      });
      try {
        return await Promise.race([execute(input, active), interrupted.promise]);
      } finally {
        listener[Symbol.dispose]();
      }
    },
  };
}
