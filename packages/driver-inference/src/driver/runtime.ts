import type { compileSchema, Invocation, TaskDriver } from "@quasit/core";

import type { Metrics } from "./metrics.js";
import {
  type Json,
  type JsonObject,
  type Model,
  type SessionOptions,
  type Tool,
  type Prompt,
  type Session,
} from "./contract.js";
import { type Limits } from "./limits.js";
import { type Result, type Update } from "./result.js";

/** One prompt and its host-provided controls. All model attempts share the same deadline. */
export interface Turn {
  invocation?: Invocation | undefined;
  prompt: string;
  outputSchema?: JsonObject | undefined;
  signal: AbortSignal;
  /** Throw on cancellation or elapsed time, including before a delayed timer has had a chance to fire. */
  checkDeadline: () => void;
  /** Report a provider credential failure without forwarding its details to the host. */
  providerAuthFailure?: () => void;
  /** Add known tokens when an attempt lacks the fields required for a usage event. */
  partialUsage?: (input: number, output: number) => void;
  /** Publish progress for this turn. Final results travel through the prompt promise. */
  update: (event: Update) => void;
  /** Invoke a tool on the host and await its JSON result. */
  call: (name: string, args: JsonObject) => Promise<Json>;
}

/** In-memory state for one session. The host serializes calls to prompt. */
export interface Conversation {
  prompt(turn: Turn): Promise<Result>;
  /** Release the session after the last prompt settles, including any cancellation cleanup. */
  dispose(): void;
}

/** A host tool copied and checked before its session waits, with the validator compiled from its input schema. */
export type BoundTool = Tool & { validate: ReturnType<typeof compileSchema> };
export type BoundOptions = Omit<SessionOptions, "tools"> & { tools: readonly BoundTool[] };

export interface Backend {
  models: readonly Model[];
  open(options: BoundOptions, limits: Limits, invocation?: Invocation): Promise<Conversation>;
  settle(): Promise<void>;
}

/** The task driver a host registers with the engine, plus its metrics snapshot. */
export interface InferenceDriver extends TaskDriver {
  stats(): Metrics["stats"];
  /**
   * Change the cap on sessions, or restore the default of eight without a value. No session is closed: past a lowered
   * cap, a request waits until enough sessions have ended, and a raised one admits waiting requests at once.
   */
  setMaxSessions(maxSessions?: number): void;
  /** Stop admission, cancel sessions and wait for cleanup and credential writes. */
  close(): Promise<void>;
}

/** Share one provider runtime across isolated in-memory sessions. */
export interface SessionRuntime extends InferenceDriver {
  readonly models: readonly Model[];
  /** Run one independent job and close its conversation on every exit. */
  run(input: SessionOptions & Prompt): Promise<Result>;
  /** Retain context across prompts until close, idle expiry or a failed turn. */
  createSession(options: SessionOptions): Promise<Session>;
}
