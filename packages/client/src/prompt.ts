import { randomUUID } from "node:crypto";

import { codes, QuasitError, type JsonObject, type Peer, type Params, type Update } from "@quasit/protocol";

import type { ActiveTurns, Executors } from "./callbacks.js";

/** Inputs and callbacks for one turn. The output schema applies only to this prompt. */
export interface Prompt {
  /** Task data, potentially from an untrusted source such as a chat message. */
  prompt: string;
  /** Trusted object-root JSON Schema. Keep it independent of task data. Omit it for a text answer. */
  outputSchema?: JsonObject;
  /** Abort to request cancellation. Tool side effects cannot be rolled back by the SDK. */
  signal?: AbortSignal;
  /**
   * Observe transient progress, including usage for individual model calls.
   * The SDK does not await listeners. A throw or rejection observed while the turn is active
   * closes the session. Read the final result from the prompt promise.
   */
  onUpdate?: (event: Update) => unknown;
}

interface PromptContext {
  peer: Peer;
  active: ActiveTurns;
  sessionId: string;
  tools: Executors;
  timeoutMs: number;
  includeUsage: boolean;
  cancel: () => Promise<void>;
  close: () => Promise<void>;
}

export async function runPrompt(
  { peer, active, sessionId, tools, timeoutMs, cancel, close, includeUsage }: PromptContext,
  { signal, prompt, outputSchema, onUpdate }: Prompt,
) {
  if (active.has(sessionId)) throw new QuasitError(codes.busy, "Session already has an active turn");
  if (signal?.aborted) throw new QuasitError(codes.cancelled, "Cancelled before prompt");
  const turnId = randomUUID();
  let listenerFailure: QuasitError | undefined;
  let cleanup: Promise<void> | undefined;
  const turn = {
    turnId,
    controller: new AbortController(),
    seen: new Set<string>(),
    tools,
    onUpdate(event: Update) {
      // Listener exceptions belong to this turn, never to the socket reader.
      try {
        if (onUpdate) void Promise.resolve(onUpdate(event)).catch(listenerFailed);
      } catch {
        listenerFailed();
      }
    },
  };
  active.set(sessionId, turn);

  function listenerFailed() {
    // Async listeners can settle after this session starts another turn.
    if (active.get(sessionId) !== turn || listenerFailure) return;
    listenerFailure = new QuasitError(codes.internal, "Progress listener failed");
    // Cancellation is a no-op if the worker has already completed the turn.
    // Close the session even when the final update and reply arrived together.
    cleanup = close().catch(() => undefined);
  }

  const abort = () => {
    void cancel().catch((error: unknown) => {
      if (!(error instanceof QuasitError && error.code === codes.busy)) peer.close();
    });
  };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    const params: Params<"session/prompt"> = {
      sessionId,
      turnId,
      prompt,
      ...(includeUsage && { includeUsage }),
      ...(outputSchema !== undefined && { outputSchema }),
    };
    const result = await peer.call(
      "session/prompt",
      params,
      AbortSignal.timeout(Math.min(2147483647, timeoutMs + 10000)),
      () => {
        turn.controller.abort();
      },
    );
    if (listenerFailure) throw listenerFailure;
    if ((outputSchema !== undefined) !== (result.type === "structured")) {
      throw new QuasitError(codes.invalid, "Unexpected result type");
    }
    return result;
  } catch (error) {
    if (cleanup) await cleanup;
    throw listenerFailure ?? error;
  } finally {
    signal?.removeEventListener("abort", abort);
    active.delete(sessionId);
    turn.controller.abort();
  }
}
