import type { RecordedMessage } from "../history/conversation.js";
import type { Payload, RunOutcome, RunSummary } from "../history/trace.js";
import type { TokenUsage } from "../token-usage.js";

/** Recorded activity of one call. An unfinished call has no known outcome. */
export interface InvocationSummary {
  readonly invocationId: string;
  readonly parentId?: string;
  readonly position: number;
  readonly name: string;
  readonly driver: string;
  readonly revision?: string;
  readonly status: RunOutcome | "unfinished";
  readonly error?: string;
  readonly startedAt: number;
  readonly finishedAt?: number;
  readonly durationMs?: number;
  /** Retry notices in trace order. A notice does not guarantee another dispatch. */
  readonly retries: readonly { at: number; reason: string }[];
  /** Local attempt totals, including recorded turns and excluding nested invocations. */
  readonly usage?: TokenUsage;
}

/** Only the selected call's captured payloads, with redaction markers intact. */
export interface InvocationDetails extends InvocationSummary {
  readonly runId: string;
  readonly runStatus: RunSummary["status"];
  readonly incompleteTail?: boolean;
  readonly input?: Payload;
  readonly output?: Payload;
  readonly errorText?: string;
}

/** One assistant response with its prompts and tool replies. A prefix may still await a response. */
export interface TurnNode {
  readonly kind: "turn";
  /** Zero-based within the owning invocation, independent of child call positions. */
  readonly index: number;
  readonly messages: readonly RecordedMessage[];
}

/** Each node enters the tree at its first recorded event. */
export type RunNode = InvocationNode | TurnNode;

export interface InvocationNode extends InvocationSummary {
  readonly kind: "invocation";
  readonly children: readonly RunNode[];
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
