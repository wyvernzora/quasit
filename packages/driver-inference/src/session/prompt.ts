import { codes, QuasitError } from "@quasit/core";

import type { Prompt, Tool } from "../driver/contract.js";
import type { Metrics } from "../driver/metrics.js";
import type { Conversation } from "../driver/runtime.js";

import { startDeadline } from "./deadline.js";
import { turnFor } from "./controls.js";

export interface PromptRun {
  conversation: Conversation;
  callbacks: Map<string, Tool["execute"]>;
  metrics: Metrics;
  timeoutMs: number;
  controller: AbortController;
  toolSignal: AbortSignal;
}

export function requirePrompt(prompt: unknown) {
  if (typeof prompt !== "string" || !prompt.length) {
    throw new QuasitError(codes.invalid, "Expected a nonempty prompt");
  }
}

/** Bound one prompt, including callbacks, provider retries and compaction. */
export async function runPrompt(run: PromptRun, { prompt, outputSchema, signal: parent, onUpdate }: Prompt) {
  const { conversation, metrics, controller } = run;
  const deadline = startDeadline(controller, run.timeoutMs, parent);
  try {
    deadline.check();
    requirePrompt(prompt);
    const result = await conversation.prompt(turnFor(run, deadline, { prompt, outputSchema, onUpdate }));
    deadline.check();
    metrics.finish("success", deadline.started);
    return result;
  } catch (error) {
    throw failedPrompt(run, deadline.started, error);
  } finally {
    deadline.stop();
  }
}

function failedPrompt({ controller: { signal }, metrics }: PromptRun, started: number, error: unknown) {
  const reason: unknown = signal.aborted ? signal.reason : error;
  const code = reason instanceof QuasitError && reason.code;
  metrics.finish(code === codes.timeout || code === codes.cancelled ? code : "error", started);
  return reason;
}
