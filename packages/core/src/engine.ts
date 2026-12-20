import type { TaskLimits } from "./task.js";
import type { ToolPolicy } from "./bind-tools.js";
import type { TaskCatalog } from "./task-catalog.js";
import type { TaskRuntime } from "./task-runtime.js";
import type { HistoryOptions } from "./history.js";
import type { RunReader } from "./run-store.js";
import type { HostTool, RuntimeEvent } from "./invocation.js";
import type { JsonObject } from "./json.js";
import type { ToolSource } from "./tool-source.js";

export interface EngineOptions {
  readonly history?: HistoryOptions;
  readonly tasks: TaskCatalog;
  readonly limits?: Readonly<Partial<TaskLimits>>;
  readonly tools?: readonly HostTool[];
  /** Asked once per run that names one of their tools. The host owns each source's lifetime. */
  readonly sources?: readonly ToolSource[];
  /** Without a policy, only tasks requesting no tools can run. */
  readonly policy?: ToolPolicy;
  /** The engine owns its runtime instances. Borrowed clients remain the embedder's responsibility. */
  readonly runtimes: Readonly<Record<string, TaskRuntime>>;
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
