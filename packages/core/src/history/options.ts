import type { RunStore } from "../store/run.js";

export interface HistoryOptions {
  readonly store: RunStore;
  /**
   * Persist full model-visible messages independently of input/output field filtering. Off by default. A function is
   * asked once as each run starts, and the run keeps its answer.
   */
  readonly captureConversation?: boolean | (() => boolean);
  /** Grant inspection of one run. Omission denies both lookup and discovery. */
  readonly canRead?: (runId: string) => boolean;
  /** Explicitly allow each field, including its enclosing containers. Omission hides entire payloads. */
  readonly capture?: (field: { name: string; direction: "input" | "output"; path: readonly string[] }) => boolean;
}
