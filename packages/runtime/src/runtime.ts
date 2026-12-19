import type { Json, JsonObject, Limits, Model, Result, SessionOptions, Update } from "@quasit/protocol";

export interface Turn {
  prompt: string;
  outputSchema?: JsonObject | undefined;
  signal: AbortSignal;
  checkDeadline: () => void;
  update: (event: Update) => void;
  call: (name: string, args: JsonObject) => Promise<Json>;
}

export interface Conversation {
  prompt(turn: Turn): Promise<Result>;
  dispose(): void;
}

export interface Runtime {
  models: readonly Model[];
  open(options: SessionOptions, limits: Limits): Promise<Conversation>;
  settle(): Promise<void>;
}
