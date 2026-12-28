import { codes, type Invocation, QuasitError } from "@quasit/core";

import { bindSession } from "../session/bind.js";
import { SessionPool } from "../session/pool.js";
import { inferenceTasks } from "../task/driver.js";
import { prepareSession, preparePrompt } from "../session/request.js";

import type { InferenceDriverOptions, SessionOptions, Session } from "./contract.js";
import { boundedInteger, limitsFor } from "./limits.js";
import { Metrics } from "./metrics.js";
import type { Backend, SessionRuntime } from "./runtime.js";

/** Reserve capacity before asynchronous setup. Shutdown also waits for pending opens. */
export function createHost(backend: Backend, options: InferenceDriverOptions): SessionRuntime {
  const idle = boundedInteger("idleMs", options.idleMs ?? 300000);
  const ceilings = limitsFor(options.limits ?? {});
  const sessions = new Set<Session>();
  const opening = new Set<Promise<Session>>();
  const metrics = new Metrics();
  const { stats } = metrics;
  const sessionsCap = (maxSessions = 8) => boundedInteger("maxSessions", maxSessions);
  const pool = new SessionPool(sessionsCap(options.maxSessions), stats);
  let closing = false;
  const closed = Promise.withResolvers<undefined>();

  async function open(request: SessionOptions, invocation?: Invocation, signal = invocation?.signal) {
    if (closing) throw new QuasitError(codes.closed, "Runtime closed");
    const { options, tools, limits } = prepareSession(request, ceilings);
    await pool.take(signal);
    try {
      // The request can be cancelled while take() resumes. Open nothing for it then.
      if (signal?.aborted) throw new QuasitError(codes.cancelled, "Session request cancelled");
      const conversation = await backend.open({ ...options, tools }, limits, invocation);
      const session = bindSession({
        conversation,
        tools,
        metrics,
        limits,
        idleMs: idle,
        release: () => {
          sessions.delete(session);
          pool.release();
        },
      });
      sessions.add(session);
      stats.opened++;
      return session;
    } catch (error) {
      pool.release();
      throw error;
    }
  }

  async function createSession(options: SessionOptions, invocation?: Invocation, signal?: AbortSignal) {
    const opened = open(options, invocation, signal);
    opening.add(opened);
    try {
      const session = await opened;
      if (closing) throw new QuasitError(codes.closed, "Runtime closed");
      return session;
    } finally {
      opening.delete(opened);
    }
  }

  async function shutdown(): Promise<undefined> {
    // Revoke live turns synchronously, even while another conversation is opening.
    for (const session of sessions) void session.close();
    await Promise.allSettled(opening);
    await Promise.all(Array.from(sessions, session => session.close()));
    await backend.settle();
  }

  return {
    ...inferenceTasks(backend.models, createSession),
    models: structuredClone(backend.models),
    stats: () => structuredClone(stats),
    setMaxSessions(maxSessions) {
      pool.resize(sessionsCap(maxSessions));
    },
    createSession: options => createSession(options),
    async run({ prompt, outputSchema, signal, onUpdate, ...options }) {
      const input = {
        prompt,
        ...(outputSchema !== undefined && { outputSchema: structuredClone(outputSchema) }),
        ...(signal && { signal }),
        ...(onUpdate && { onUpdate }),
      };
      preparePrompt(input);
      const session = await createSession(options, undefined, signal);
      try {
        return await session.prompt(input);
      } finally {
        void session.close();
      }
    },
    close() {
      if (!closing) {
        closing = true;
        pool.close();
        void shutdown().then(closed.resolve, closed.reject);
      }
      return closed.promise;
    },
  };
}
