import type { Json, JsonObject } from "@quasit/core";

export type SandboxTool = (input: JsonObject, signal: AbortSignal) => Json | Promise<Json>;

export interface SandboxOptions {
  /** Self-contained ECMAScript module with a callable default export. */
  source: string;
  input: Json;
  tools?: Readonly<Record<string, SandboxTool>>;
  signal?: AbortSignal;
  /** Called when the guest has made every call it can and its entry point has not settled: at first, and after each reply. */
  drained?: (() => void) | undefined;
  /** The guest's frozen clock, in whole milliseconds since the epoch. Defaults to the host's time. No limit is measured from it. */
  startedAt?: number | undefined;
  limits?: {
    cpuMs?: number;
    timeoutMs?: number;
    memoryBytes?: number;
    /** Calls past this many fail the invocation with `limit`. Unset allows any number. */
    maxCalls?: number;
    /** Total UTF-8 bytes of the tool arguments, and apart from them of the replies, one invocation can exchange. */
    maxToolBytes?: number;
  };
}
