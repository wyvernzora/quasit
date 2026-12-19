import { randomUUID } from "node:crypto";

import { createJSONRPCRequest } from "json-rpc-2.0";

import { codes, QuasitError, disconnected } from "./errors.js";
import { responses, type Method, type Params, type Reply } from "./contract.js";
import { maxPending } from "./limits.js";
import type { Frame } from "./wire.generated.js";

export class PendingRequests {
  private readonly pending = new Map<
    string,
    { resolve: (result: unknown) => void; reject: (error: Error) => void; onResponse: (() => void) | undefined }
  >();

  constructor(
    private readonly write: (message: unknown) => void,
    private readonly close: () => void,
  ) {}
  rejectAll() {
    for (const request of this.pending.values()) request.reject(disconnected());
    this.pending.clear();
  }

  receive(frame: Exclude<Frame, { method: string }>) {
    if (typeof frame.id !== "string") return;
    const pending = this.pending.get(frame.id);
    if (!pending) return;
    this.pending.delete(frame.id);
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
    if (this.pending.size >= maxPending) throw new QuasitError(codes.busy, "Too many pending requests");
    const key = randomUUID();
    const pending = Promise.withResolvers<unknown>();
    const abort = () => {
      if (signal.reason instanceof QuasitError) pending.reject(signal.reason);
      else {
        pending.reject(new QuasitError(codes.timeout, "RPC deadline exceeded. Pending actions may have completed."));
        this.close();
      }
    };
    this.pending.set(key, { ...pending, onResponse });
    signal.addEventListener("abort", abort, { once: true });
    try {
      this.write(createJSONRPCRequest(key, method, params));
      const parsed = responses[method].safeParse(await pending.promise);
      if (!parsed.success) throw new QuasitError(codes.invalid, "Invalid response");
      return parsed.data;
    } finally {
      signal.removeEventListener("abort", abort);
      this.pending.delete(key);
    }
  }
}
