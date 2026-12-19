import type { Socket } from "node:net";

import { createJSONRPCNotification } from "json-rpc-2.0";

import { notification, type Handlers, type Method, type Params, type Reply } from "./contract.js";
import type { Notification } from "./wire.generated.js";
import { FrameReader, writeFrame } from "./framing.js";
import { PendingRequests } from "./pending.js";
import { disconnected } from "./errors.js";
import { createDispatcher } from "./dispatch.js";

export function isLoopback(host: string) {
  return host === "127.0.0.1" || host === "::1";
}

export class Peer {
  private readonly reader = new FrameReader();
  private readonly pending: PendingRequests;
  private readonly dispatch: ReturnType<typeof createDispatcher>;
  private readonly lifetime = new AbortController();
  readonly signal: AbortSignal = this.lifetime.signal;

  constructor(
    private readonly socket: Socket,
    handlers: Handlers,
    private readonly onUpdate?: (params: Notification) => void,
  ) {
    const write = this.write.bind(this);
    const close = this.close.bind(this);
    this.pending = new PendingRequests(write, close);
    this.dispatch = createDispatcher(handlers, write, close, () => {
      this.disconnect(true);
    });
    socket.setNoDelay();
    socket.on("data", (chunk: Buffer) => {
      if (this.signal.aborted) return;
      try {
        this.read(chunk);
      } catch {
        this.close();
      }
    });
    socket.on("error", close);
    socket.on("close", close);
  }

  close() {
    this.disconnect(false);
  }

  private disconnect(flush: boolean) {
    if (this.signal.aborted) return;
    this.lifetime.abort(disconnected());
    if (flush) this.socket.destroySoon();
    else this.socket.destroy();
    this.pending.rejectAll();
    this.reader.clear();
  }

  async call<M extends Method>(
    method: M,
    params: Params<M>,
    signal: AbortSignal = AbortSignal.timeout(10000),
    onResponse?: () => void,
  ): Promise<Reply<M>> {
    if (this.signal.aborted) throw disconnected();
    return this.pending.call(method, params, signal, onResponse);
  }

  update(params: Notification) {
    this.write(createJSONRPCNotification("session/update", params));
  }

  private write(message: unknown) {
    if (this.signal.aborted) throw disconnected();
    writeFrame(this.socket, message);
  }

  private read(chunk: Buffer) {
    for (const frame of this.reader.read(chunk)) {
      if (!("method" in frame)) this.pending.receive(frame);
      else if (frame.id !== undefined) this.dispatch(frame.id, frame.method, frame.params);
      else if (frame.method === "session/update") this.onUpdate?.(notification.parse(frame.params));
      if (this.signal.aborted) return;
    }
  }
}
