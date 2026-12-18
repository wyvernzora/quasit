import { randomUUID } from 'node:crypto';
import type { Socket } from 'node:net';
import {
  createJSONRPCRequest,
  createJSONRPCNotification,
  createJSONRPCSuccessResponse,
  createJSONRPCErrorResponse,
} from 'json-rpc-2.0';
import { z } from 'zod';
import {
  codes,
  QuasitError,
  MAX_FRAME,
  requests,
  responses,
  notification,
  type Handlers,
  type Method,
  type Params,
  type Reply,
} from './contract.js';

export function isLoopback(host: string) {
  return host === '127.0.0.1' || host === '::1';
}

const id = z.union([z.string().max(128), z.int()]);
const base = z.strictObject({ jsonrpc: z.literal('2.0'), id });
const envelope = z.union([
  base.extend({ method: z.string(), params: z.unknown(), id: id.optional() }),
  base.extend({ result: z.unknown() }),
  base.extend({ error: z.object({ code: z.int(), message: z.string() }) }),
]);
const maxPending = 128;
const disconnected = () =>
  new QuasitError(codes.disconnected, 'Connection lost. Pending actions may have completed.');

export class Peer {
  private readonly pending = new Map<
    string,
    { resolve: (result: unknown) => void; reject: (error: Error) => void }
  >();
  private readonly incoming = new Set<string | number>();
  private readonly lifetime = new AbortController();
  readonly signal: AbortSignal = this.lifetime.signal;
  private readonly decoder = new TextDecoder('utf8', { fatal: true });
  private readonly fragments: Buffer[] = [];
  private bytes = 0;

  constructor(
    private readonly socket: Socket,
    private readonly handlers: Handlers,
    private readonly onUpdate?: (params: z.infer<typeof notification>) => void,
  ) {
    socket.setNoDelay();
    socket.on('data', (chunk: Buffer) => {
      try {
        this.read(chunk);
      } catch {
        this.close();
      }
    });
    socket.on('error', () => {
      this.close();
    });
    socket.on('close', () => {
      this.close();
    });
  }

  close() {
    if (this.signal.aborted) return;
    this.lifetime.abort(disconnected());
    this.socket.destroy();
    for (const request of this.pending.values()) request.reject(disconnected());
    this.pending.clear();
    this.fragments.length = 0;
  }

  async call<M extends Method>(
    method: M,
    params: Params<M>,
    signal: AbortSignal = AbortSignal.timeout(10000),
  ): Promise<Reply<M>> {
    if (this.signal.aborted) throw disconnected();
    signal.throwIfAborted();
    if (this.pending.size >= maxPending)
      throw new QuasitError(codes.busy, 'Too many pending requests');
    const key = randomUUID();
    const pending = Promise.withResolvers<unknown>();
    const abort = () => {
      if (signal.reason instanceof QuasitError) pending.reject(signal.reason);
      else {
        pending.reject(
          new QuasitError(
            codes.timeout,
            'RPC deadline exceeded. Pending actions may have completed.',
          ),
        );
        this.close();
      }
    };
    this.pending.set(key, pending);
    signal.addEventListener('abort', abort, { once: true });
    try {
      this.write(createJSONRPCRequest(key, method, params));
      const parsed = responses[method].safeParse(await pending.promise);
      if (!parsed.success) throw new QuasitError(codes.invalid, 'Invalid response');
      return parsed.data as Reply<M>;
    } finally {
      signal.removeEventListener('abort', abort);
      this.pending.delete(key);
    }
  }

  update(params: z.infer<typeof notification>) {
    this.write(createJSONRPCNotification('session/update', params));
  }

  private write(message: unknown) {
    if (this.signal.aborted) throw disconnected();
    const line = JSON.stringify(message) + '\n';
    const length = Buffer.byteLength(line);
    if (length > MAX_FRAME) throw new QuasitError(codes.limit, 'Frame too large');
    if (this.socket.writableLength + length > 4 * MAX_FRAME) {
      this.socket.destroy();
      throw disconnected();
    }
    this.socket.write(line);
  }

  private read(chunk: Buffer) {
    let start = 0;
    while (start < chunk.length && !this.signal.aborted) {
      const end = chunk.indexOf(10, start);
      const part = chunk.subarray(start, end < 0 ? chunk.length : end);
      this.bytes += part.length;
      if (this.bytes >= MAX_FRAME) {
        this.close();
        return;
      }
      this.fragments.push(part);
      if (end < 0) return;
      const line = this.decoder.decode(Buffer.concat(this.fragments, this.bytes));
      this.fragments.length = 0;
      this.bytes = 0;
      start = end + 1;
      const frame = envelope.parse(JSON.parse(line));
      if ('method' in frame) {
        if (frame.id === undefined) {
          if (frame.method === 'session/update') this.onUpdate?.(notification.parse(frame.params));
          continue;
        }
        if (this.incoming.size >= maxPending || this.incoming.has(frame.id)) {
          this.close();
          return;
        }
        this.incoming.add(frame.id);
        void this.handle(frame.id, frame.method, frame.params).catch(() => {
          this.close();
        });
      } else if (typeof frame.id === 'string') {
        const pending = this.pending.get(frame.id);
        if ('error' in frame)
          pending?.reject(new QuasitError(frame.error.code, frame.error.message));
        else pending?.resolve(frame.result);
      }
    }
  }

  private async handle(key: string | number, method: string, params: unknown) {
    try {
      if (!Object.hasOwn(requests, method) || !Object.hasOwn(this.handlers, method)) {
        throw new QuasitError(codes.method, 'Unknown method');
      }
      const name = method as Method;
      const parsed = requests[name].safeParse(params);
      if (!parsed.success) throw new QuasitError(codes.invalid, 'Invalid request parameters');
      // The method selects both the parser and the matching handler.
      const handler = this.handlers[name] as (args: typeof parsed.data) => unknown;
      const value = await handler(parsed.data);
      this.write(createJSONRPCSuccessResponse(key, value));
    } catch (error) {
      const fault =
        error instanceof QuasitError ? error : new QuasitError(codes.internal, 'Request failed');
      this.write(createJSONRPCErrorResponse(key, fault.code, fault.message));
    } finally {
      this.incoming.delete(key);
    }
  }
}
