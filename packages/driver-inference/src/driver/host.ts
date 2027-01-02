import { SessionPool } from "../session/pool.js";
import { inferenceTasks } from "../task/driver.js";

import type { InferenceDriverOptions, Session } from "./contract.js";
import { boundedInteger, type Limits, limitsFor } from "./limits.js";
import { Metrics } from "./metrics.js";
import type { Backend, SessionRuntime } from "./runtime.js";
import { createSession, runDirect } from "./sessions.js";

export interface HostState {
  backend: Backend;
  idleMs: number;
  ceilings: Limits;
  sessions: Set<Session>;
  opening: Set<Promise<Session>>;
  metrics: Metrics;
  pool: SessionPool;
  closing: boolean;
  closed: PromiseWithResolvers<undefined>;
}

const sessionsCap = (maxSessions = 8) => boundedInteger("maxSessions", maxSessions);

/** Reserve capacity before asynchronous setup. Shutdown also waits for pending opens. */
export function createHost(backend: Backend, options: InferenceDriverOptions): Omit<SessionRuntime, "setProviders"> {
  const idleMs = boundedInteger("idleMs", options.idleMs ?? 300000);
  const ceilings = limitsFor(options.limits ?? {});
  const sessions = new Set<Session>();
  const opening = new Set<Promise<Session>>();
  const metrics = new Metrics();
  const pool = new SessionPool(sessionsCap(options.maxSessions), metrics.stats);
  const closed = Promise.withResolvers<undefined>();
  const host: HostState = { backend, idleMs, ceilings, sessions, opening, metrics, pool, closing: false, closed };
  return {
    ...inferenceTasks(backend, (request, invocation) => createSession(host, request, invocation)),
    get models() {
      return structuredClone(backend.models);
    },
    stats: () => structuredClone(metrics.stats),
    setMaxSessions(maxSessions) {
      pool.resize(sessionsCap(maxSessions));
    },
    createSession: request => createSession(host, request),
    run: input => runDirect(host, input),
    close: () => closeHost(host),
  };
}

function closeHost(host: HostState) {
  if (!host.closing) {
    host.closing = true;
    host.pool.close();
    void shutdown(host).then(host.closed.resolve, host.closed.reject);
  }
  return host.closed.promise;
}

async function shutdown({ sessions, opening, backend }: HostState): Promise<undefined> {
  // Revoke live turns synchronously, even while another conversation is opening.
  for (const session of sessions) {
    void session.close();
  }
  await Promise.allSettled(opening);
  await Promise.all(Array.from(sessions, session => session.close()));
  await backend.settle();
}
