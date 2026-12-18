import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type Socket } from 'node:net';
import { createServer as createTlsServer } from 'node:tls';
import {
  codes,
  isLoopback,
  limitsSchema,
  Peer,
  QuasitError,
  VERSION,
  type Limits,
  type Params,
  type Update,
} from '@quasit/protocol';
import type { Runtime, Conversation } from '@quasit/runtime';

export interface WorkerOptions {
  runtime: Runtime;
  token: string;
  id?: string;
  host?: string;
  port?: number;
  tls?: { cert: Buffer; key: Buffer };
  maxSessions?: number;
  idleMs?: number;
  limits?: Partial<Limits>;
}

interface Session {
  conversation: Conversation;
  limits: Limits;
  idle?: NodeJS.Timeout;
  active?: { turnId: string; controller: AbortController };
}

const digest = (value: string) => createHash('sha256').update(value).digest();
const cancelled = () =>
  new QuasitError(codes.cancelled, 'Cancelled. Pending actions may have completed.');

export async function listen({
  runtime,
  token,
  id = 'general',
  host = '127.0.0.1',
  port = 0,
  tls,
  maxSessions = 8,
  idleMs = 300000,
  limits,
}: WorkerOptions) {
  if (!tls && !isLoopback(host)) throw new Error('TLS is required outside loopback');
  if (!token || token.length > 4096 || !id || id.length > 256)
    throw new Error('Invalid worker ID or token');
  if (![idleMs, maxSessions].every((n) => Number.isSafeInteger(n) && n > 0 && n <= 2147483647))
    throw new Error('Invalid worker capacity or idle timeout');
  const worker = {
    id,
    maxSessions,
    idleMs,
    limits: limitsSchema.parse({
      timeoutMs: 1800000,
      maxToolCalls: 128,
      maxTurns: 64,
      maxCorrections: 2,
      maxOutputBytes: 262144,
      ...limits,
    }),
  };
  const metrics = {
    active: 0,
    opened: 0,
    closed: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    expired: 0,
    elapsedMs: 0,
    inputTokens: 0,
    outputTokens: 0,
    cleanupFailures: 0,
    retries: { validation: 0, batch: 0, missing: 0, provider: 0, compaction: 0 },
  };
  const credentials = digest(token);
  const sockets = new Set<Socket>();

  function accept(socket: Socket) {
    const sessions = new Map<string, Session>();
    let authenticated = false;
    const handshake = setTimeout(() => {
      peer.close();
    }, 10000);
    function authorize(target?: string) {
      if (!authenticated) throw new QuasitError(codes.unauthorized, 'Initialize first');
      if (target !== undefined && target !== id)
        throw new QuasitError(codes.unavailable, 'Unknown worker');
    }
    function close(sessionId: string) {
      const session = sessions.get(sessionId);
      if (!session) return;
      sessions.delete(sessionId);
      clearTimeout(session.idle);
      session.active?.controller.abort(cancelled());
      try {
        session.conversation.dispose();
      } catch {
        metrics.cleanupFailures++;
      }
      metrics.active--;
      metrics.closed++;
    }
    function arm(sessionId: string, session: Session) {
      session.idle = setTimeout(() => {
        metrics.expired++;
        close(sessionId);
      }, idleMs);
    }
    async function open(options: Params<'session/new'>) {
      authorize(options.worker);
      if (metrics.active >= maxSessions) throw new QuasitError(codes.busy, 'Worker at capacity');
      const effective = { ...worker.limits };
      for (const key of Object.keys(effective) as (keyof Limits)[]) {
        effective[key] = Math.min(effective[key], options[key] ?? effective[key]);
      }
      metrics.active++;
      try {
        const conversation = await runtime.open(options, effective);
        if (peer.signal.aborted) {
          conversation.dispose();
          throw cancelled();
        }
        const sessionId = randomUUID();
        const session = { conversation, limits: effective };
        sessions.set(sessionId, session);
        arm(sessionId, session);
        metrics.opened++;
        return { sessionId };
      } catch (error) {
        metrics.active--;
        throw error;
      }
    }
    async function prompt({ sessionId, turnId, prompt, outputSchema }: Params<'session/prompt'>) {
      authorize();
      const session = sessions.get(sessionId);
      if (!session) throw new QuasitError(codes.closed, 'Unknown or expired session');
      if (session.active) throw new QuasitError(codes.busy, 'Session already has an active turn');
      clearTimeout(session.idle);
      const controller = new AbortController();
      const { signal } = controller;
      session.active = { controller, turnId };
      const start = Date.now();
      const deadline = performance.now() + session.limits.timeoutMs;
      const expire = () => {
        controller.abort(
          new QuasitError(codes.timeout, 'Deadline exceeded. Pending actions may have completed.'),
        );
      };
      const timer = setTimeout(expire, session.limits.timeoutMs);
      function checkDeadline() {
        if (performance.now() >= deadline) expire();
        signal.throwIfAborted();
      }
      const interrupted = Promise.withResolvers<never>();
      signal.addEventListener(
        'abort',
        () => {
          interrupted.reject(signal.reason);
        },
        { once: true },
      );
      function update(event: Update) {
        if (signal.aborted) return;
        if (event.type === 'usage') {
          metrics.inputTokens += event.input;
          metrics.outputTokens += event.output;
        }
        if (event.type === 'retry') metrics.retries[event.reason]++;
        peer.update({ sessionId, turnId, event });
      }
      try {
        const result = await Promise.race([
          interrupted.promise,
          session.conversation.prompt({
            prompt,
            outputSchema,
            signal,
            update,
            async call(name, args) {
              checkDeadline();
              const reply = await peer.call(
                'tools/call',
                { sessionId, turnId, callId: randomUUID(), name, arguments: args },
                signal,
              );
              return reply.output;
            },
          }),
        ]);
        checkDeadline();
        metrics.completed++;
        return result;
      } catch (error) {
        metrics.failed++;
        if (signal.aborted) metrics.cancelled++;
        close(sessionId);
        throw error;
      } finally {
        clearTimeout(timer);
        metrics.elapsedMs += Date.now() - start;
        delete session.active;
        if (sessions.has(sessionId)) arm(sessionId, session);
      }
    }
    const peer: Peer = new Peer(socket, {
      initialize(params) {
        if (authenticated || !timingSafeEqual(credentials, digest(params.token)))
          throw new QuasitError(codes.unauthorized, 'Authentication failed');
        if (params.version !== VERSION)
          throw new QuasitError(codes.version, 'Unsupported protocol version');
        authenticated = true;
        clearTimeout(handshake);
        return {
          version: VERSION,
          capabilities: ['sessions', 'client-tools', 'structured', 'cancel'],
        };
      },
      'workers/list'() {
        authorize();
        return [worker];
      },
      'workers/describe'(params) {
        authorize(params.worker);
        return worker;
      },
      'models/list'(params) {
        authorize(params.worker);
        return [...runtime.models];
      },
      'session/new': open,
      'session/prompt': prompt,
      'session/cancel'({ sessionId, turnId }) {
        authorize();
        const active = sessions.get(sessionId)?.active;
        if (active?.turnId === turnId) active.controller.abort(cancelled());
        return {};
      },
      'session/close'({ sessionId }) {
        authorize();
        close(sessionId);
        return {};
      },
    });
    peer.signal.addEventListener(
      'abort',
      () => {
        clearTimeout(handshake);
        for (const sessionId of sessions.keys()) close(sessionId);
      },
      { once: true },
    );
  }

  const server = tls
    ? createTlsServer({ ...tls, handshakeTimeout: 10000 }, accept)
    : createServer(accept);
  server.maxConnections = 256;
  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  server.listen(port, host);
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing TCP address');
  return {
    port: address.port,
    stats: () => structuredClone(metrics),
    async close() {
      const stopped = once(server, 'close');
      server.close();
      for (const socket of sockets) socket.destroy();
      await stopped;
      await runtime.settle();
    },
  };
}
