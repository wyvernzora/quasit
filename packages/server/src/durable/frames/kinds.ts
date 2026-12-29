import type { ConversationMessage, JournalBodies, JsonObject, TaskLimits, TestPlan } from "@quasit/core";

/** The run's frozen inputs. */
export interface EnvelopeBody {
  readonly task: string;
  readonly input: JsonObject;
  /** What a test run does with its calls. */
  readonly test?: TestPlan;
  /** The host's ceilings when the run was admitted. A manifest can still lower them. */
  readonly limits: Readonly<TaskLimits>;
  readonly snapshot: {
    readonly commit?: string;
    /** Only a test run has one. */
    readonly overlayDigest?: string;
    /** The revisions of the tasks that the run can reach. */
    readonly tasks: readonly string[];
  };
}

/**
 * What core records of a step, with the time at which the step took its position: for an open and for a host tool's
 * result when the call was issued, for a task's close when the task ended.
 */
type Recorded<K extends keyof JournalBodies> = JournalBodies[K] & { readonly at: number };

/** One message of an inference task's conversation. */
export interface MessageBody {
  readonly at: number;
  readonly message: ConversationMessage;
}

export const retryReasons = ["provider", "validation", "missing", "batch", "compaction", "other"] as const;

/** A task tried again. It is no evidence that a request was sent. */
export interface RetryBody {
  readonly at: number;
  readonly reason: (typeof retryReasons)[number];
}

/** What the sources of tools listed when the run began. */
export interface DiscoveryBody {
  readonly at: number;
  /** Always empty so far: no run asks its sources before its first call yet. */
  readonly listing: readonly [];
}

/** The body of each kind of frame. */
export interface FrameBodies {
  readonly envelope: EnvelopeBody;
  readonly discovery: DiscoveryBody;
  readonly open: Recorded<"open">;
  readonly result: Recorded<"result">;
  readonly close: Recorded<"close">;
  readonly message: MessageBody;
  readonly retry: RetryBody;
}

export type FrameKind = keyof FrameBodies;
