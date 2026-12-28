import { addAbortListener } from "node:events";

import { codes, QuasitError } from "@quasit/core";

import type { Session, Prompt } from "../driver/contract.js";

import { armIdleTimer, closeSession, dispose, type SessionBinding, type SessionState } from "./lifecycle.js";
import { runPrompt } from "./prompt.js";

/** Dispose exactly once, after Pi has restored its hooks. Only idle sessions expire. */
export function bindSession(binding: SessionBinding): Session {
  const state: SessionState = {
    ...binding,
    callbacks: new Map(binding.tools.map(tool => [tool.name, tool.execute])),
    closed: Promise.withResolvers<undefined>(),
    closing: false,
    active: undefined,
    idle: undefined,
  };
  state.idle = armIdleTimer(state);
  return {
    close: () => closeSession(state),
    prompt: input => promptSession(state, input),
  };
}

async function promptSession(state: SessionState, input: Prompt) {
  if (state.closing) {
    throw new QuasitError(codes.closed, "Session closed");
  }
  if (state.active) {
    throw new QuasitError(codes.busy, "Session already has an active turn");
  }
  clearTimeout(state.idle);
  const active = new AbortController();
  state.active = active;
  const { signal } = active;
  // A provider may acknowledge cancellation late. Retain the slot until execute settles.
  const interrupted = Promise.withResolvers<never>();
  const listener = addAbortListener(signal, () => {
    state.closing = true;
    interrupted.reject(signal.reason);
  });
  try {
    return await Promise.race([executePrompt(state, input, active), interrupted.promise]);
  } finally {
    listener[Symbol.dispose]();
  }
}

async function executePrompt(state: SessionState, input: Prompt, controller: AbortController) {
  const { conversation, callbacks, metrics, limits } = state;
  const scope = new AbortController();
  const toolSignal = AbortSignal.any([controller.signal, scope.signal]);
  try {
    return await runPrompt(
      { conversation, callbacks, metrics, timeoutMs: limits.timeoutMs, controller, toolSignal },
      input,
    );
  } catch (error) {
    state.closing = true;
    throw error;
  } finally {
    state.active = undefined;
    if (state.closing) {
      dispose(state);
    } else {
      state.idle = armIdleTimer(state);
    }
    // Cleanup handlers can call close(). The completed result must survive that call.
    scope.abort();
  }
}
