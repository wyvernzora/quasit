import type { Json, JsonObject } from "@quasit/core";

export type SandboxTool = (input: JsonObject, signal: AbortSignal) => Json | Promise<Json>;

export interface SandboxOptions {
  /** Self-contained ECMAScript module with a callable default export. */
  source: string;
  input: Json;
  tools?: Readonly<Record<string, SandboxTool>>;
  signal?: AbortSignal;
  limits?: {
    cpuMs?: number;
    timeoutMs?: number;
    memoryBytes?: number;
    /** Calls past this many fail the invocation with `limit`. Unset allows any number. */
    maxCalls?: number;
  };
}
