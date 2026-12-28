import { addAbortListener } from "node:events";

import { codes, QuasitError } from "@quasit/core";

import type { Prompt, Tool } from "../driver/contract.js";
import type { Metrics } from "../driver/metrics.js";
import type { Conversation } from "../driver/runtime.js";

export function requirePrompt(prompt: unknown) {
  if (typeof prompt !== "string" || !prompt.length) throw new QuasitError(codes.invalid, "Expected a nonempty prompt");
}

/** Bound one prompt, including callbacks, provider retries and compaction. */
export async function runPrompt(
  conversation: Conversation,
  callbacks: Map<string, Tool["execute"]>,
  metrics: Metrics,
  timeoutMs: number,
  controller: AbortController,
  toolSignal: AbortSignal,
  { prompt, outputSchema, signal: parent, onUpdate }: Prompt,
) {
  const { stats } = metrics;
  const { signal } = controller;
  const started = performance.now();
  const expire = () => {
    controller.abort(new QuasitError(codes.timeout, "Prompt deadline exceeded"));
  };
  const cancel = () => {
    controller.abort(new QuasitError(codes.cancelled, "Prompt cancelled"));
  };
  const listenerFailed = () => {
    controller.abort(new QuasitError(codes.internal, "Progress listener failed"));
  };
  const listener = parent && addAbortListener(parent, cancel);
  const timer = setTimeout(expire, timeoutMs);
  let authFailed = false;

  function checkDeadline() {
    if (parent?.aborted) cancel();
    if (performance.now() - started >= timeoutMs) expire();
    signal.throwIfAborted();
  }

  function addTokens(input: number, output: number) {
    stats.inputTokens += input;
    stats.outputTokens += output;
  }

  try {
    checkDeadline();
    requirePrompt(prompt);
    const result = await conversation.prompt({
      prompt,
      outputSchema: outputSchema === undefined ? undefined : structuredClone(outputSchema),
      signal,
      checkDeadline,
      partialUsage: addTokens,
      providerAuthFailure() {
        if (authFailed || signal.aborted) return;
        authFailed = true;
        stats.providerAuthFailures++;
        stats.lastProviderAuthFailure = Date.now() / 1000;
      },
      update(event) {
        if (signal.aborted) return;
        if (event.type === "usage") addTokens(event.input, event.output);
        if (event.type === "retry") stats.retries[event.reason]++;
        try {
          if (onUpdate) void Promise.resolve(onUpdate(event)).catch(listenerFailed);
        } catch {
          listenerFailed();
        }
      },
      async call(name, args) {
        checkDeadline();
        const execute = callbacks.get(name);
        if (!execute) throw new QuasitError(codes.tool, "Unknown tool");
        // Host code can ignore cancellation. Discard late replies without replay.
        const interrupted = Promise.withResolvers<never>();
        const action = Promise.resolve().then(() => {
          checkDeadline();
          return execute(structuredClone(args), { signal: toolSignal });
        });
        const abort = addAbortListener(signal, () => {
          interrupted.reject(signal.reason);
        });
        try {
          return await Promise.race([action, interrupted.promise]);
        } finally {
          abort[Symbol.dispose]();
        }
      },
    });
    checkDeadline();
    metrics.finish("success", started);
    return result;
  } catch (error) {
    const reason: unknown = signal.aborted ? signal.reason : error;
    const code = reason instanceof QuasitError && reason.code;
    metrics.finish(code === codes.timeout || code === codes.cancelled ? code : "error", started);
    throw reason;
  } finally {
    clearTimeout(timer);
    listener?.[Symbol.dispose]();
  }
}
