import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { connect as tcpConnect, isIP } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import {
  codes,
  isLoopback,
  Peer,
  QuasitError,
  VERSION,
  type Json,
  type JsonObject,
  type Params,
  type Result,
  type SessionOptions,
  type ToolDescriptor,
  type Update,
} from '@quasit/protocol';

export {
  codes,
  QuasitError,
  type Json,
  type JsonObject,
  type Model,
  type Result,
  type Update,
} from '@quasit/protocol';

export interface Tool extends ToolDescriptor {
  execute: (
    args: JsonObject,
    context: { signal: AbortSignal; callId: string },
  ) => Json | Promise<Json>;
}
export type SessionConfig = Omit<SessionOptions, 'tools'> & { tools?: readonly Tool[] };
export interface Prompt {
  prompt: string;
  outputSchema?: JsonObject;
  signal?: AbortSignal;
  onUpdate?: (event: Update) => void;
}
export interface ConnectionOptions {
  host?: string;
  port: number;
  token: string;
  tls?: { ca?: string | Buffer; servername?: string };
}
export interface Session {
  readonly id: string;
  prompt(input: Prompt): Promise<Result>;
  cancel(): Promise<void>;
  close(): Promise<void>;
}

interface Active {
  turnId: string;
  controller: AbortController;
  seen: Set<string>;
  tools: Map<string, Tool>;
  onUpdate: Prompt['onUpdate'];
}

const closed = () => new QuasitError(codes.closed, 'Unknown or closed session');

export async function connect({ host = '127.0.0.1', port, token, tls }: ConnectionOptions) {
  if (!tls && !isLoopback(host)) throw new Error('TLS is required outside loopback');
  const socket = tls
    ? tlsConnect({
        host,
        port,
        servername: tls.servername ?? (isIP(host) ? '' : host),
        ...(tls.ca && { ca: tls.ca }),
        rejectUnauthorized: true,
      })
    : tcpConnect({ host, port });
  const active = new Map<string, Active>();
  const peer = new Peer(
    socket,
    {
      async 'tools/call'({ sessionId, turnId, callId, name, arguments: args }) {
        const turn = active.get(sessionId);
        const tool = turn?.tools.get(name);
        if (
          turn?.turnId !== turnId ||
          !tool ||
          turn.seen.has(callId) ||
          turn.controller.signal.aborted
        )
          throw closed();
        turn.seen.add(callId);
        // Release the inbound RPC slot even if a cancelled client tool ignores its signal.
        const { signal } = turn.controller;
        const interrupted = Promise.withResolvers<never>();
        const abort = () => {
          interrupted.reject(closed());
        };
        signal.addEventListener('abort', abort, { once: true });
        try {
          const output = await Promise.race([
            interrupted.promise,
            Promise.resolve().then(() => {
              signal.throwIfAborted();
              return tool.execute(args, { signal, callId });
            }),
          ]);
          signal.throwIfAborted();
          return { output };
        } catch {
          throw new QuasitError(codes.tool, 'Client tool failed');
        } finally {
          signal.removeEventListener('abort', abort);
        }
      },
    },
    ({ sessionId, turnId, event }) => {
      const turn = active.get(sessionId);
      if (turn?.turnId === turnId && !turn.controller.signal.aborted) turn.onUpdate?.(event);
    },
  );
  peer.signal.addEventListener('abort', () => {
    for (const turn of active.values()) turn.controller.abort();
    active.clear();
  });
  try {
    await once(socket, tls ? 'secureConnect' : 'connect', { signal: AbortSignal.timeout(10000) });
    await peer.call('initialize', { version: VERSION, token }, AbortSignal.timeout(10000));
  } catch (error) {
    peer.close();
    throw error;
  }

  async function createSession({ tools = [], ...config }: SessionConfig): Promise<Session> {
    const descriptors = tools.map(({ name, description, inputSchema }) => ({
      name,
      description,
      inputSchema,
    }));
    const { sessionId } = await peer.call('session/new', { ...config, tools: descriptors });
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    let disposed = false;
    async function cancel() {
      const turn = active.get(sessionId);
      if (!turn) return;
      turn.controller.abort();
      await peer.call('session/cancel', { sessionId, turnId: turn.turnId });
    }
    return {
      id: sessionId,
      async prompt({ signal, prompt, outputSchema, onUpdate }) {
        if (disposed) throw closed();
        if (active.has(sessionId))
          throw new QuasitError(codes.busy, 'Session already has an active turn');
        if (signal?.aborted) throw new QuasitError(codes.cancelled, 'Cancelled before prompt');
        const turnId = randomUUID();
        let listenerFailure: QuasitError | undefined;
        const turn = {
          turnId,
          controller: new AbortController(),
          seen: new Set<string>(),
          tools: byName,
          onUpdate(event: Update) {
            // Listener exceptions belong to this turn, never to the socket reader.
            try {
              onUpdate?.(event);
            } catch {
              listenerFailure = new QuasitError(codes.internal, 'Progress listener failed');
              abort();
            }
          },
        };
        active.set(sessionId, turn);
        const abort = () => {
          void cancel().catch(() => {
            peer.close();
          });
        };
        signal?.addEventListener('abort', abort, { once: true });
        try {
          const params: Params<'session/prompt'> = { sessionId, turnId, prompt, outputSchema };
          const result = await peer.call(
            'session/prompt',
            params,
            AbortSignal.timeout(Math.min(2147483647, (config.timeoutMs ?? 1800000) + 10000)),
          );
          if (listenerFailure) throw listenerFailure;
          if ((outputSchema !== undefined) !== (result.type === 'structured')) {
            throw new QuasitError(codes.invalid, 'Unexpected result type');
          }
          return result;
        } catch (error) {
          throw listenerFailure ?? error;
        } finally {
          signal?.removeEventListener('abort', abort);
          active.delete(sessionId);
          turn.controller.abort();
        }
      },
      cancel,
      async close() {
        if (disposed) return;
        disposed = true;
        active.get(sessionId)?.controller.abort();
        if (!peer.signal.aborted) await peer.call('session/close', { sessionId });
      },
    };
  }

  return {
    listWorkers: () => peer.call('workers/list', {}),
    describeWorker: (worker: string) => peer.call('workers/describe', { worker }),
    listModels: (worker: string) => peer.call('models/list', { worker }),
    createSession,
    async run({ prompt, signal, onUpdate, outputSchema, ...config }: SessionConfig & Prompt) {
      if (signal?.aborted) throw new QuasitError(codes.cancelled, 'Cancelled before run');
      const session = await createSession(config);
      try {
        return await session.prompt({
          prompt,
          ...(signal && { signal }),
          ...(onUpdate && { onUpdate }),
          ...(outputSchema !== undefined && { outputSchema }),
        });
      } finally {
        await session.close();
      }
    },
    close: () => {
      peer.close();
    },
  };
}

export type Client = Awaited<ReturnType<typeof connect>>;
