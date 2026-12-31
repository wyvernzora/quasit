import type { TokenUsage } from "@quasit/core";

import type {
  CloseFact,
  InvocationFact,
  RetryFact,
  RootSummary,
  TurnFact,
} from "../../../../dist/durable/history/tree/facts.js";

export const start = Date.parse("2026-12-27T09:00:00.000Z");

export const shown = { conversation: true, payloads: true };

export const run = (more: Partial<RootSummary> = {}): RootSummary => ({
  runId: "run-1",
  task: "report",
  startedAt: start,
  status: "running",
  ...more,
});

export const invocation = (path: string, more: Partial<InvocationFact> = {}): InvocationFact => ({
  type: "invocation",
  path,
  at: start,
  name: "tool",
  driver: "host",
  ...more,
});

export const turn = (path: string, index: number, more: Partial<TurnFact> = {}): TurnFact => ({
  type: "turn",
  path,
  at: start,
  index,
  attempt: index,
  messages: { captured: false },
  ...more,
});

export const retry = (path: string, attempt: number): RetryFact => ({
  type: "retry",
  path,
  at: start,
  attempt,
  reason: "provider",
});

export const close = (path: string, more: Partial<CloseFact> = {}): CloseFact => ({
  type: "close",
  path,
  at: start + 5,
  status: "succeeded",
  ...more,
});

export const tokens = (input: number, output: number): TokenUsage => ({
  input,
  output,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: input + output,
  complete: true,
});
