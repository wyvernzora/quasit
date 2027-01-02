import type { Artifact, compileSchema, Contract, Execution, TaskDriver } from "@quasit/core";

import type { Metrics } from "./metrics.js";
import {
  type Json,
  type JsonObject,
  type KeyedProvider,
  type Model,
  type SessionOptions,
  type Tool,
  type Prompt,
  type Session,
} from "./contract.js";
import { type Limits } from "./limits.js";
import type { InferenceInvocation } from "./recorder.js";
import { type Result, type Update } from "./result.js";

/** All model attempts share the same deadline. */
export interface Turn {
  invocation?: InferenceInvocation | undefined;
  prompt: string;
  outputSchema?: JsonObject | undefined;
  signal: AbortSignal;
  /** Throw on cancellation or elapsed time, including before a delayed timer has had a chance to fire. */
  checkDeadline: () => void;
  /** Report a provider credential failure without forwarding its details to the host. */
  providerAuthFailure?: () => void;
  /** Add known tokens when an attempt lacks the fields required for a usage event. */
  partialUsage?: (input: number, output: number) => void;
  /** Final results travel through the prompt promise. */
  update: (event: Update) => void;
  call: (name: string, args: JsonObject) => Promise<Json>;
}

/** The host serializes calls to prompt. */
export interface Conversation {
  prompt(turn: Turn): Promise<Result>;
  /** Release the session after the last prompt settles, including any cancellation cleanup. */
  dispose(): void;
}

/** A host tool copied and checked before its session waits, with the validator compiled from its input schema. */
export type BoundTool = Tool & { validate: ReturnType<typeof compileSchema> };
export type BoundOptions = Omit<SessionOptions, "tools"> & { tools: readonly BoundTool[] };

export interface Backend {
  /** What is offered now, which can change. */
  readonly models: readonly Model[];
  open(options: BoundOptions, limits: Limits, invocation?: InferenceInvocation): Promise<Conversation>;
  settle(): Promise<void>;
}

export interface InferenceDriver extends TaskDriver {
  open(artifact: Artifact, contract: Contract, invocation: InferenceInvocation): Promise<Execution>;
  stats(): Metrics["stats"];
  /**
   * Change the cap on sessions, or restore the default of eight without a value. No session is closed: past a lowered
   * cap, a request waits until enough sessions have ended, and a raised one admits waiting requests at once.
   */
  setMaxSessions(maxSessions?: number): void;
  /**
   * Replace the providers that have a key of the host. One that is not in the list is taken out: a model of an own
   * provider is unknown then, and a known provider has only what is stored or in the environment. One that is known
   * and has null as its key sends nothing. A session that is open goes on with the new key and address, or sends nothing
   * more.
   *
   * @throws If a key is empty or an ID cannot be taken. Nothing has changed then.
   */
  setProviders(providers: readonly KeyedProvider[]): Promise<void>;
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
