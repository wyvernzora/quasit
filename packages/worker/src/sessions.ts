import { randomUUID } from "node:crypto";

import { codes, QuasitError, type Limits, type Params, type Peer } from "@quasit/protocol";
import type { Runtime, Conversation } from "@quasit/runtime";

import type { Worker } from "./options.js";
import type { Metrics } from "./metrics.js";
import { deferDisposal } from "./disposal.js";
import { runPrompt } from "./prompt.js";

interface Session {
  conversation: Conversation;
  limits: Limits;
  idle?: NodeJS.Timeout;
  active?: { turnId: string; controller: AbortController };
}
const cancelled = () => new QuasitError(codes.cancelled, "Cancelled. Pending actions may have completed.");

/**
 * Manage the sessions owned by a single authenticated connection.
 * Reserve worker capacity before async setup and release it on failure or close.
 * Only idle sessions are eligible for expiry.
 */
export function createSessions(
  worker: Worker,
  runtime: Runtime,
  metrics: Metrics,
  peer: Peer,
  track: <T>(task: Promise<T>) => Promise<T>,
) {
  const { idleMs, maxSessions } = worker;
  const sessions = new Map<string, Session>();

  function close(sessionId: string) {
    const session = sessions.get(sessionId);
    if (!session) return;
    sessions.delete(sessionId);
    clearTimeout(session.idle);
    session.active?.controller.abort(cancelled());
    session.conversation.dispose();
    metrics.stats.active--;
    metrics.stats.closed++;
  }

  function arm(sessionId: string, session: Session) {
    session.idle = setTimeout(() => {
      metrics.stats.expired++;
      close(sessionId);
    }, idleMs);
  }

  async function open(options: Params<"session/new">) {
    if (metrics.stats.active >= maxSessions) {
      metrics.stats.capacityRejections++;
      throw new QuasitError(codes.busy, "Worker at capacity");
    }
    const effective = { ...worker.limits };
    for (const key of Object.keys(effective) as (keyof Limits)[]) {
      effective[key] = Math.min(effective[key], options[key] ?? effective[key]);
    }
    metrics.stats.active++;
    try {
      const conversation = deferDisposal(await runtime.open(options, effective), metrics);
      if (peer.signal.aborted) {
        conversation.dispose();
        throw cancelled();
      }
      const sessionId = randomUUID();
      const session = { conversation, limits: effective };
      sessions.set(sessionId, session);
      arm(sessionId, session);
      metrics.stats.opened++;
      return { sessionId };
    } catch (error) {
      metrics.stats.active--;
      throw error;
    }
  }

  async function prompt(params: Params<"session/prompt">) {
    const { sessionId, turnId } = params;
    const session = sessions.get(sessionId);
    if (!session) throw new QuasitError(codes.closed, "Unknown or expired session");
    if (session.active) throw new QuasitError(codes.busy, "Session already has an active turn");
    clearTimeout(session.idle);
    const controller = new AbortController();
    session.active = { controller, turnId };
    try {
      // Cancellation can settle the RPC while the underlying runtime still has cleanup to do.
      const execute: Conversation["prompt"] = turn => track(session.conversation.prompt(turn));
      return await runPrompt(peer, metrics, execute, session.limits.timeoutMs, controller, params);
    } catch (error) {
      close(sessionId);
      throw error;
    } finally {
      delete session.active;
      if (sessions.has(sessionId)) arm(sessionId, session);
    }
  }

  function cancel(sessionId: string, turnId: string) {
    const active = sessions.get(sessionId)?.active;
    if (active?.turnId === turnId) active.controller.abort(cancelled());
  }

  function closeAll() {
    for (const sessionId of sessions.keys()) close(sessionId);
  }
  return { open, prompt, cancel, close, closeAll };
}
