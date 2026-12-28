import { addAbortListener } from "node:events";

import { codes, type JsonObject, QuasitError } from "@quasit/core";

import type { Prompt } from "../driver/contract.js";
import type { Metrics } from "../driver/metrics.js";
import type { Update } from "../driver/result.js";
import type { Turn } from "../driver/runtime.js";

import type { Deadline } from "./deadline.js";
import type { PromptRun } from "./prompt.js";

type Stats = Metrics["stats"];

interface PromptInput {
  prompt: string;
  outputSchema: JsonObject | undefined;
  onUpdate: Prompt["onUpdate"] | undefined;
}

export function turnFor(run: PromptRun, deadline: Deadline, { prompt, outputSchema, onUpdate }: PromptInput): Turn {
  const { stats } = run.metrics;
  const { signal } = run.controller;
  return {
    prompt,
    outputSchema: outputSchema === undefined ? undefined : structuredClone(outputSchema),
    signal,
    checkDeadline: deadline.check,
    partialUsage: (input, output) => {
      addTokens(stats, input, output);
    },
    providerAuthFailure: authFailureCounter(stats, signal),
    update: updatePublisher(stats, signal, onUpdate, deadline.listenerFailed),
    call: (name, args) => callTool(run, deadline, name, args),
  };
}

function addTokens(stats: Stats, input: number, output: number) {
  stats.inputTokens += input;
  stats.outputTokens += output;
}

function authFailureCounter(stats: Stats, signal: AbortSignal) {
  let authFailed = false;
  return () => {
    if (authFailed || signal.aborted) {
      return;
    }
    authFailed = true;
    stats.providerAuthFailures++;
    stats.lastProviderAuthFailure = Date.now() / 1000;
  };
}

function updatePublisher(stats: Stats, signal: AbortSignal, onUpdate: Prompt["onUpdate"], onFailure: () => void) {
  return (event: Update) => {
    if (signal.aborted) {
      return;
    }
    if (event.type === "usage") {
      addTokens(stats, event.input, event.output);
    }
    if (event.type === "retry") {
      stats.retries[event.reason]++;
    }
    try {
      if (onUpdate) {
        void Promise.resolve(onUpdate(event)).catch(onFailure);
      }
    } catch {
      onFailure();
    }
  };
}

async function callTool(run: PromptRun, deadline: Deadline, name: string, args: JsonObject) {
  const { controller, toolSignal } = run;
  const { signal } = controller;
  deadline.check();
  const execute = run.callbacks.get(name);
  if (!execute) {
    throw new QuasitError(codes.tool, "Unknown tool");
  }
  // Host code can ignore cancellation. Discard late replies without replay.
  const interrupted = Promise.withResolvers<never>();
  const action = Promise.resolve().then(() => {
    deadline.check();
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
}
