import type { CallMode, ConversationMessage, JsonObject, QuasitError, TestPlan, TokenUsage } from "@quasit/core";

/** The run's frozen inputs. */
export interface EnvelopeBody {
  readonly task: string;
  readonly input: JsonObject;
  /** What a test run does with its calls. */
  readonly test?: TestPlan;
  readonly snapshot: {
    readonly commit?: string;
    /** Only a test run has one. */
    readonly overlayDigest?: string;
    /** The revisions of the tasks that the run can reach. */
    readonly tasks: readonly string[];
  };
}

/** A call that was made, as it was before any of its work. Its parent and its position are in its path. */
export interface OpenBody {
  /** When the call began, or left the queue if it waited for a slot. */
  readonly at: number;
  /** When the call was made, if it waited for a slot. */
  readonly queuedAt?: number;
  readonly name: string;
  readonly driver: string;
  readonly revision?: string;
  readonly readOnly?: true;
  readonly mode?: CallMode;
  readonly unlisted?: true;
  /** The call's exact input, absent when it was too large to be recorded. */
  readonly input?: JsonObject;
}

interface Success {
  readonly at: number;
  readonly status: "succeeded";
  /** The exact output, which a replay answers the call with. */
  readonly output: JsonObject;
}

interface Failure {
  readonly at: number;
  readonly status: "failed" | "cancelled";
  readonly error: QuasitError["code"];
}

/** How a host tool's call ended. It is also the call's close. A failure's `errorText` is what the tool reported. */
export type ResultBody = Success | (Failure & { readonly errorText?: string });

/** How a task's call ended. A task's failure never carries text. */
export type CloseBody = (Success | Failure) & { readonly usage?: TokenUsage };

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

/** The run's last record, which a replay must reach with as many calls and the same result. */
export interface EndBody {
  readonly at: number;
  readonly calls: number;
  /** A SHA-256 digest in unpadded base64url. */
  readonly resultDigest: string;
}

/** The body of each kind of frame. */
export interface FrameBodies {
  readonly envelope: EnvelopeBody;
  readonly open: OpenBody;
  readonly result: ResultBody;
  readonly close: CloseBody;
  readonly message: MessageBody;
  readonly retry: RetryBody;
  readonly end: EndBody;
}

export type FrameKind = keyof FrameBodies;
