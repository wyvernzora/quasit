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

export interface InferenceDriverOptions {
  maxSessions?: number;
  idleMs?: number;
  limits?: Partial<Limits>;
}
