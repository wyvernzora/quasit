import type { ToolPolicy } from "./bind-tools.js";
import type { CellCatalog } from "./cell-catalog.js";
import type { CellRuntime } from "./cell-runtime.js";
import type { HostTool, RuntimeEvent } from "./invocation.js";
import type { JsonObject } from "./json.js";

export interface EngineOptions {
  readonly cells: CellCatalog;
  readonly tools?: readonly HostTool[];
  /** Without a policy, only cells requesting no tools can run. */
  readonly policy?: ToolPolicy;
  /** The engine owns its runtime instances. Borrowed clients remain the embedder's responsibility. */
  readonly runtimes: Readonly<Record<string, CellRuntime>>;
  /** Disposal failures are diagnostic. They never overwrite a known result or cause a retry. */
  readonly onCleanupError?: (error: unknown) => unknown;
}

export interface InvokeOptions {
  readonly revision?: string;
  readonly signal?: AbortSignal;
  readonly onEvent?: (event: RuntimeEvent) => unknown;
}

export interface Engine {
  invoke(name: string, input: JsonObject, options?: InvokeOptions): Promise<{ output: JsonObject }>;
  /** Stop admission immediately, drain admitted work and close each owned runtime once. */
  close(): Promise<void>;
}
