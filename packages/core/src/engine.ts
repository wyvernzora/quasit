import type { CellLimits } from "./cell.js";
import type { ToolPolicy } from "./bind-tools.js";
import type { CellCatalog } from "./cell-catalog.js";
import type { CellRuntime } from "./cell-runtime.js";
import type { HistoryOptions } from "./history.js";
import type { RunReader } from "./run-store.js";
import type { HostTool, RuntimeEvent } from "./invocation.js";
import type { JsonObject } from "./json.js";

export interface EngineOptions {
  readonly history?: HistoryOptions;
  readonly cells: CellCatalog;
  readonly limits?: Readonly<Partial<CellLimits>>;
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
  /** Cancellation raced a live host operation. Reconcile its effect before retrying. */
  readonly onUncertainEffect?: (operation: { alias: string; target: string }) => unknown;
  readonly onEvent?: (event: RuntimeEvent) => unknown;
}

export interface RunResult {
  readonly runId: string;
  readonly output: JsonObject;
  readonly historyIncomplete?: true;
}

export interface Engine {
  readonly runs: RunReader;
  invoke(name: string, input: JsonObject, options?: InvokeOptions): Promise<RunResult>;
  /** Stop admission immediately, drain admitted work and close each owned runtime once. */
  close(options?: { cancel?: boolean }): Promise<void>;
}
