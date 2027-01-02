import type { TaskLimits } from "../task/manifest.js";
import type { ToolPolicy } from "../bind/tools.js";
import type { TaskCatalog } from "../task/catalog.js";
import type { TaskDriver } from "../task/driver.js";
import type { HistoryOptions } from "../history/options.js";
import type { RunReader } from "../store/run.js";
import type { HostTool, DriverEvent } from "../invocation/interface.js";
import type { JsonObject } from "../json.js";
import type { ToolSource } from "../tools/source.js";
import type { TestPlan } from "../test-run/plan.js";
import type { RunOrigin } from "../history/trace.js";

export interface EngineOptions {
  readonly history?: HistoryOptions;
  readonly tasks: TaskCatalog;
  /**
   * The ceilings of every run. A function is asked once as each run starts, so a host can change them while the engine
   * runs, and a run keeps the ceilings it started with.
   */
  readonly limits?: Readonly<Partial<TaskLimits>> | (() => Readonly<Partial<TaskLimits>>);
  readonly tools?: readonly HostTool[];
  /** Asked once per run that names one of their tools, unless the run names its own. The host owns each source's lifetime. */
  readonly sources?: readonly ToolSource[];
  /** Without a policy, only tasks requesting no tools can run. */
  readonly policy?: ToolPolicy;
  /** The engine owns its driver instances. Borrowed clients remain the embedder's responsibility. */
  readonly drivers: Readonly<Record<string, TaskDriver>>;
  /** Disposal failures are diagnostic. They never overwrite a known result or cause a retry. */
  readonly onCleanupError?: (error: unknown) => unknown;
}

export interface InvokeOptions {
  readonly revision?: string;
  /** `false` runs this call without a run record. Limits, tool policy and cancellation apply unchanged. */
  readonly record?: boolean;
  readonly signal?: AbortSignal;
  /** Cancellation raced a live host operation. Reconcile its effect before retrying. */
  readonly onUncertainEffect?: (operation: { alias: string; target: string }) => unknown;
  readonly onEvent?: (event: DriverEvent) => unknown;
  /** Make the run a test run: each call of its tree is answered, live or refused as the plan says. */
  readonly test?: TestPlan;
  /**
   * This run's own implementations of host tools the engine has, each with exactly the engine tool's contract and
   * schema tier, for example over stores that only this run uses.
   */
  readonly tools?: readonly HostTool[];
  /**
   * The catalog this run reads its tasks from, once, in place of the engine's, for example a workspace under changes
   * that no other run sees. The whole call tree resolves against its snapshot.
   */
  readonly tasks?: TaskCatalog;
  /**
   * The tool sources this run asks, read once when it starts, in place of the engine's, for example the connections a
   * host held when the run started, which it then keeps open until the run has settled.
   */
  readonly sources?: readonly ToolSource[];
  /** The automation that starts this run, which its header records. */
  readonly workflow?: { readonly id: string; readonly name: string };
  /** What started this run, which its header records. The engine derives it from nothing else. */
  readonly origin?: RunOrigin;
  /** The ID of the run whose failure this run reports, which its header records. */
  readonly failedRun?: string;
}

export interface RunResult {
  readonly runId: string;
  readonly output: JsonObject;
  readonly historyIncomplete?: true;
}

export interface RunHandle {
  readonly runId: string;
  /** Settles like `invoke`. The engine already observes a rejection, so a host may drop it. */
  readonly result: Promise<RunResult>;
  /**
   * Resolves once the run's work, disposal and history writes have finished, never before `result` settles. A
   * timeout or cancellation settles `result` at once while uncooperative work winds down. Never rejects.
   */
  readonly settled: Promise<void>;
}

export interface Engine {
  readonly runs: RunReader;
  /** Settle with the finished run. Equivalent to awaiting `result` from `start`. */
  invoke(name: string, input: JsonObject, options?: InvokeOptions): Promise<RunResult>;
  /**
   * Resolve once the run is admitted: its task is resolved and, with history, its header is stored, so a
   * permitted reader sees it as running. A run that ends before then rejects with the `RunError` `invoke` gives.
   */
  start(name: string, input: JsonObject, options?: InvokeOptions): Promise<RunHandle>;
  /** Stop admission immediately, drain admitted work and close each owned driver once. */
  close(options?: { cancel?: boolean }): Promise<void>;
}
