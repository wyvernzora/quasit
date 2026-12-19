import { randomUUID } from "node:crypto";

import { codes, QuasitError, type Params, type Peer, type Update } from "@quasit/protocol";
import type { Conversation } from "@quasit/runtime";

import type { Metrics } from "./metrics.js";

/**
 * Run one prompt under a monotonic deadline and route progress and tool calls
 * to its client. Cancellation settles the RPC immediately while the worker tracks
 * the runtime promise separately through cleanup.
 */
export async function runPrompt(
  peer: Peer,
  metrics: Metrics,
  execute: Conversation["prompt"],
  timeoutMs: number,
  controller: AbortController,
  { sessionId, turnId, prompt, outputSchema, includeUsage }: Params<"session/prompt">,
) {
  const { signal } = controller;
  const start = Date.now();
  const deadline = performance.now() + timeoutMs;
  const expire = () => {
    controller.abort(new QuasitError(codes.timeout, "Deadline exceeded. Pending actions may have completed."));
  };
  const timer = setTimeout(expire, timeoutMs);

  function checkDeadline() {
    if (performance.now() >= deadline) expire();
    signal.throwIfAborted();
  }
  const interrupted = Promise.withResolvers<never>();
  signal.addEventListener(
    "abort",
    () => {
      interrupted.reject(signal.reason);
    },
    { once: true },
  );

  function update(event: Update) {
    if (signal.aborted) return;
    if (event.type === "usage") {
      metrics.inputTokens += event.input;
      metrics.outputTokens += event.output;
    }
    if (event.type === "retry") metrics.retries[event.reason]++;
    peer.update({ sessionId, turnId, event });
  }
  try {
    const result = await Promise.race([
      interrupted.promise,
      execute({
        prompt,
        outputSchema,
        signal,
        checkDeadline,
        update,
        async call(name, args) {
          checkDeadline();
          const reply = await peer.call(
            "tools/call",
            { sessionId, turnId, callId: randomUUID(), name, arguments: args },
            signal,
          );
          return reply.output;
        },
      }),
    ]);
    checkDeadline();
    metrics.completed++;
    // Older v1 clients reject unknown properties on a successful reply.
    const { usage, ...answer } = result;
    return includeUsage && usage ? result : answer;
  } catch (error) {
    metrics.failed++;
    if (signal.aborted) metrics.cancelled++;
    throw error;
  } finally {
    clearTimeout(timer);
    metrics.elapsedMs += Date.now() - start;
  }
}
