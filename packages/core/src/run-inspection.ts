import type { Payload, RunOutcome, RunSummary } from "./run-trace.js";
import type { TokenUsage } from "./token-usage.js";

/** Recorded activity of one call. An unfinished call has no known outcome. */
export interface InvocationSummary {
  readonly invocationId: string;
  readonly parentId?: string;
  readonly position: number;
  readonly name: string;
  readonly runtime: string;
  readonly revision?: string;
  readonly status: RunOutcome | "unfinished";
  readonly error?: string;
  readonly startedAt: number;
  readonly finishedAt?: number;
  readonly durationMs?: number;
  /** Retry notices in trace order. A notice does not guarantee another dispatch. */
  readonly retries: readonly { at: number; reason: string }[];
  /** Local attempt totals, excluding all children. */
  readonly usage?: TokenUsage;
}

/** Only the selected call's captured payloads, with redaction markers intact. */
export interface InvocationDetails extends InvocationSummary {
  readonly runId: string;
  readonly runStatus: RunSummary["status"];
  readonly incompleteTail?: boolean;
  readonly input?: Payload;
  readonly output?: Payload;
}

/** Calls appear in dispatch order, regardless of completion order. */
export interface InvocationNode extends InvocationSummary {
  readonly children: readonly InvocationNode[];
}

/** A run may fail before any invocation starts. */
export interface RunTree extends RunSummary {
  readonly incompleteTail?: boolean;
  readonly finishedAt?: number;
  readonly durationMs?: number;
  readonly error?: string;
  /** Sum of reported local usage across all recorded finishes. */
  readonly usage?: TokenUsage;
  readonly calls: readonly InvocationNode[];
}
