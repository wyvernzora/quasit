import type { Json, JsonObject, Limits, Model, Result, SessionOptions, Update } from "@quasit/protocol";

/** One prompt and its worker-provided controls. All model attempts share the same deadline. */
export interface Turn {
  prompt: string;
  outputSchema?: JsonObject | undefined;
  signal: AbortSignal;
  /** Throw on cancellation or elapsed time, including before a delayed timer has had a chance to fire. */
  checkDeadline: () => void;
  /** Report a provider credential failure without forwarding its details to the client. */
  providerAuthFailure?: () => void;
  /** Add known tokens when an attempt lacks the fields required for a v1 usage event. */
  partialUsage?: (input: number, output: number) => void;
  /** Publish progress for this turn. Final results travel through the prompt promise. */
  update: (event: Update) => void;
  /** Invoke a tool on the owning client and await its JSON result. */
  call: (name: string, args: JsonObject) => Promise<Json>;
}

/** In-memory state for one session. The worker serializes calls to prompt. */
export interface Conversation {
  prompt(turn: Turn): Promise<Result>;
  /** Release the session after the last prompt settles, including any cancellation cleanup. */
  dispose(): void;
}

/** Worker-wide provider configuration and credentials shared by isolated conversations. */
export interface Runtime {
  models: readonly Model[];
  /** Create a conversation with the effective limits selected by the worker. */
  open(options: SessionOptions, limits: Limits): Promise<Conversation>;
  /** Wait for outstanding credential writes during worker shutdown. */
  settle(): Promise<void>;
}
