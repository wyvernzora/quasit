import { randomUUID } from "node:crypto";

import { codes, QuasitError, type JsonObject, type Peer, type Params, type Update } from "@quasit/protocol";

import type { ActiveTurns, Tool } from "./callbacks.js";

export interface Prompt {
  prompt: string;
  outputSchema?: JsonObject;
  signal?: AbortSignal;
  onUpdate?: (event: Update) => void;
}

interface PromptContext {
  peer: Peer;
  active: ActiveTurns;
  sessionId: string;
  tools: Map<string, Tool>;
  timeoutMs: number;
  cancel: () => Promise<void>;
}

export async function runPrompt(
  { peer, active, sessionId, tools, timeoutMs, cancel }: PromptContext,
  { signal, prompt, outputSchema, onUpdate }: Prompt,
) {
  if (active.has(sessionId)) throw new QuasitError(codes.busy, "Session already has an active turn");
  if (signal?.aborted) throw new QuasitError(codes.cancelled, "Cancelled before prompt");
  const turnId = randomUUID();
  let listenerFailure: QuasitError | undefined;
  const turn = {
    turnId,
    controller: new AbortController(),
    seen: new Set<string>(),
    tools,
    onUpdate(event: Update) {
      // Listener exceptions belong to this turn, never to the socket reader.
      try {
        onUpdate?.(event);
      } catch {
        listenerFailure = new QuasitError(codes.internal, "Progress listener failed");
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
  signal?.addEventListener("abort", abort, { once: true });
  try {
    const params: Params<"session/prompt"> = {
      sessionId,
      turnId,
      prompt,
      ...(outputSchema !== undefined && { outputSchema }),
    };
    const result = await peer.call(
      "session/prompt",
      params,
      AbortSignal.timeout(Math.min(2147483647, timeoutMs + 10000)),
    );
    if (listenerFailure) throw listenerFailure;
    if ((outputSchema !== undefined) !== (result.type === "structured")) {
      throw new QuasitError(codes.invalid, "Unexpected result type");
    }
    return result;
  } catch (error) {
    throw listenerFailure ?? error;
  } finally {
    signal?.removeEventListener("abort", abort);
    active.delete(sessionId);
    turn.controller.abort();
  }
}
