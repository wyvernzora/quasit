import { randomUUID } from "node:crypto";

import { createJSONRPCRequest } from "json-rpc-2.0";

import { codes, QuasitError, disconnected } from "./errors.js";
import { responses, type Method, type Params, type Reply } from "./contract.js";
import { maxPending } from "./limits.js";
import type { Frame } from "./wire.generated.js";

/**
 * Track outbound calls and give queued cleanup requests the next free slots.
 * A null entry holds a cancelled call’s slot until the remote side replies.
 */
export class PendingRequests {
  private readonly pending = new Map<
    string,
    { resolve: (result: unknown) => void; reject: (error: Error) => void; onResponse: (() => void) | undefined } | null
  >();

  // Only teardown requests may wait for a slot. Keep this queue bounded too.
  private readonly waiting = new Map<string, () => void>();

  constructor(
    private readonly write: (message: unknown) => void,
    private readonly close: () => void,
  ) {}
  rejectAll() {
    for (const request of this.pending.values()) request?.reject(disconnected());
    this.pending.clear();
    this.waiting.clear();
  }

  private release(key: string) {
    if (!this.pending.delete(key) || this.waiting.delete(key)) return;
    const next = this.waiting.entries().next().value;
    if (next) {
      const [id, send] = next;
      this.waiting.delete(id);
      send();
    }
  }

  receive(frame: Exclude<Frame, { method: string }>) {
    if (typeof frame.id !== "string") return;
    const pending = this.pending.get(frame.id);
    if (pending === undefined || this.waiting.has(frame.id)) return;
    this.release(frame.id);
    if (!pending) return;
    if ("error" in frame) pending.reject(new QuasitError(frame.error.code, frame.error.message));
    else pending.resolve(frame.result);
    // The next frame in this chunk is dispatched before any promise continuation.
    pending.onResponse?.();
  }

  async call<M extends Method>(
    method: M,
    params: Params<M>,
    signal: AbortSignal,
    onResponse?: () => void,
  ): Promise<Reply<M>> {
    signal.throwIfAborted();
    // If every slot holds a long-running prompt, even a queued cancel cannot progress.
    if (method === "session/prompt" && this.pending.size >= maxPending - 1)
      throw new QuasitError(codes.busy, "No available prompt slot");
    const full = this.pending.size >= maxPending;
    const cleanup = method === "session/cancel" || method === "session/close";
    if (full && (!cleanup || this.waiting.size >= maxPending))
      throw new QuasitError(codes.busy, "Too many pending requests");
    const key = randomUUID();
    const pending = Promise.withResolvers<unknown>();
    const abort = () => {
      if (!this.pending.has(key)) return;
      if (this.waiting.has(key)) {
        this.release(key);
        pending.reject(new QuasitError(codes.busy, "No available RPC slot"));
        return;
      }
      // Local cancellation cannot free the receiver's slot. Keep only the ID
      // until a late reply or disconnect, dropping all turn-specific callbacks.
      this.pending.set(key, null);
      if (signal.reason instanceof QuasitError) pending.reject(signal.reason);
      else {
        pending.reject(new QuasitError(codes.timeout, "RPC deadline exceeded. Pending actions may have completed."));
        if (method !== "session/close") this.close();
      }
    };
    const send = () => {
      try {
        this.write(createJSONRPCRequest(key, method, params));
      } catch (error) {
        this.release(key);
        pending.reject(error);
      }
    };
    this.pending.set(key, { ...pending, onResponse });
    signal.addEventListener("abort", abort, { once: true });
    try {
      if (full) this.waiting.set(key, send);
      else send();
      const parsed = responses[method].safeParse(await pending.promise);
      if (!parsed.success) throw new QuasitError(codes.invalid, "Invalid response");
      return parsed.data;
    } finally {
      signal.removeEventListener("abort", abort);
    }
  }
}
