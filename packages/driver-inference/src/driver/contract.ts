import type { Json, JsonObject, SchemaTier } from "@quasit/core";

import type { Limits } from "./limits.js";
import type { Result, Update } from "./result.js";

export type { Json, JsonObject } from "@quasit/core";

export interface Model {
  readonly id: string;
  readonly reasoningEfforts: readonly ("off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max")[];
}

/** The model sees the declaration. Only the host can run the callback. */
export interface Tool {
  name: string;
  description: string;
  inputSchema: JsonObject;
  /** Use "foreign" for a schema published by a third-party server. Defaults to "strict". */
  schemaTier?: SchemaTier | undefined;
  /** The tool asks a person. Calls that come after one of it in the same answer of the model are not made. */
  asksPerson?: true | undefined;
  /** Honor cancellation. The signal also fires when the turn ends, including on success. */
  execute: (args: JsonObject, context: { signal: AbortSignal }) => Json | Promise<Json>;
}

export interface SessionOptions extends Partial<Limits> {
  model: string;
  reasoningEffort?: Model["reasoningEfforts"][number];
  instructions?: string;
  tools?: readonly Tool[];
}

export interface Prompt {
  prompt: string;
  outputSchema?: JsonObject;
  signal?: AbortSignal;
  onUpdate?: (event: Update) => unknown;
}

/** A private conversation. Only one prompt may run at a time. */
export interface Session {
  prompt(input: Prompt): Promise<Result>;
  /** Abort any active prompt and dispose the conversation. Safe to repeat. */
  close(): Promise<void>;
}

/** A provider that Pi knows, by Pi's ID of it. It gets the key at its own address. */
export interface KnownProvider {
  readonly id: string;
  /** Taken literally. Null for none that may be used, which any ID can have. No other is used in its place then. */
  readonly key: string | null;
}

export interface OwnModel {
  /** The provider's name of it. A task writes the ID of the provider and a slash before it. */
  readonly id: string;
  readonly contextTokens: number;
  readonly outputTokens: number;
  readonly reasoning: boolean;
}

/** A provider with an address of its own, where the chat completions of OpenAI are spoken. */
export interface OwnProvider extends KnownProvider {
  readonly key: string;
  readonly address: string;
  readonly models: readonly OwnModel[];
}

export type KeyedProvider = KnownProvider | OwnProvider;

export interface InferenceDriverOptions {
  maxSessions?: number;
  idleMs?: number;
  limits?: Partial<Limits>;
}
