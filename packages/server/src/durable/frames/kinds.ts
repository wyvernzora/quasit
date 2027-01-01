import type {
  Contract,
  ConversationMessage,
  JsonObject,
  QuasitError,
  Recorded,
  SchemaTier,
  TaskLimits,
  TestPlan,
} from "@quasit/core";

import type { LeaseRecord } from "../../engine/tools/private/leases.js";

import type { SavedRunBody } from "./saved-run/body.js";

/** All of a tool but what executes it, so that a saved call can be checked once the tool has changed or is gone. */
export interface StoredTool {
  readonly contract: Contract;
  readonly driver: string;
  readonly schemaTier: SchemaTier;
  readonly readOnly?: true;
}

/** What the policy answered for one binding: of a task by its revision, and of its tools by the alias. */
export interface Grant {
  readonly callerRevision: string;
  readonly alias: string;
  /** What the binding led to then. */
  readonly target: string;
  readonly allowed: boolean;
}

/** The connection that a source of tools was when the run was admitted. */
export interface SourcePin {
  readonly name: string;
  /** Null when no connection of that name worked. None that is added later is taken for it. */
  readonly identity: string | null;
}

/** What the run may use, as the server had it when the run was admitted. */
export interface Terms {
  /** What the host's own tools act on: what the server stores, or a state of the run alone, which only a test run has. */
  readonly state: "server" | "private";
  /** The host's own tools that the run's tasks bind. */
  readonly hosts: readonly StoredTool[];
  /** One for each binding of a task or of one of these tools. */
  readonly grants: readonly Grant[];
  /** The sources that every other binding would be of. */
  readonly sources: readonly SourcePin[];
}

/** A task that the run can reach: its revision, and the SHA-256 of the text that it was admitted with. */
export interface TaskPin {
  readonly revision: string;
  readonly digest: string;
}

/** One real model request, named by its task, that task's revision and what is asked. */
export interface ModelRequest {
  readonly task: string;
  readonly revision: string;
  readonly provider: string;
  readonly model: string;
}

/** What whoever starts a test run lets it really ask of one model for one task. */
export interface ModelGrant extends ModelRequest {
  readonly maxRequests: number;
  readonly maxTokens: number;
}

/** What a test run does with its calls, and what it may really ask of models, by exact names alone. */
export interface TestRules extends Required<TestPlan> {
  /** Only what whoever started the run consented to for this run. Core is not told of it. */
  readonly modelGrants: readonly ModelGrant[];
}

/** The run's frozen inputs. */
export interface EnvelopeBody {
  readonly task: string;
  readonly input: JsonObject;
  /** Only a test run has them. */
  readonly test?: TestRules;
  /** The host's ceilings when the run was admitted. A manifest can still lower them. */
  readonly limits: Readonly<TaskLimits>;
  readonly snapshot: {
    readonly commit?: string;
    /** Only a test run has one. */
    readonly overlayDigest?: string;
    /** Every task that the run can reach, the root first. */
    readonly tasks: readonly TaskPin[];
  };
  readonly terms: Terms;
}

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

/**
 * What the run binds of one source: the tools in the source's order, and what the policy answered for each binding of
 * one of them. A tool that the source does not have is just missing.
 */
export interface Listed {
  readonly name: string;
  readonly status: "listed";
  readonly tools: readonly StoredTool[];
  readonly grants: readonly Grant[];
}

/** The source failed, was late, or is not the one that the run was admitted with. Which of these is not told. */
export interface Unavailable {
  readonly name: string;
  readonly status: "unavailable";
}

export type Listing = Listed | Unavailable;

/** What the sources of tools listed when the run began, one for each source of its terms, in their order. */
export interface DiscoveryBody {
  readonly at: number;
  readonly listing: readonly Listing[];
}

/** What core records of an open, and what the server adds to it. */
export type OpenBody = Recorded<"open"> & {
  /** The call was refused because its caller's time was over. Never of the root. */
  readonly timeRefusal?: true;
};

/**
 * What a call of a test run did to the run's private state, whatever its caller was told: the call can have run out of
 * time or of bytes after that. No task, trace, log or error has any of it.
 */
export interface OperationReceipt extends LeaseRecord {
  /**
   * When it was applied, by which its leases and entries expire. Never before the `at` of its open or of the operation
   * before it, since a private state never goes back in time.
   */
  readonly at: number;
  /**
   * How many operations of the run were applied before it. A call takes its positions in the journal when it is issued
   * and is applied when it has its turn, so this can be another order than that of the steps.
   */
  readonly order: number;
  /** The SHA-256 of its input's text, so that it cannot pass for the receipt of a like call. */
  readonly input: string;
  /** How the operation itself ended, with the SHA-256 of its output's text. */
  readonly outcome:
    | { readonly status: "succeeded"; readonly digest: string }
    | { readonly status: "failed"; readonly error: QuasitError["code"] };
}

/** What core records of a host tool's result, and what the server adds to it. */
export type ResultBody = Recorded<"result"> & {
  /** Absent if the call was not applied to a private state, as one is not that was answered or refused. */
  readonly operation?: OperationReceipt;
  /**
   * The request of the call was handed over to be sent before the call ended for its time or was cancelled, so it may
   * have taken effect. Only of a result that is a `timeout` or `cancelled`. No task is told.
   */
  readonly handedOff?: true;
};

/**
 * The body of each kind of frame. Those that core records have the time at which the step took its position: for an
 * open and for a host tool's result when the call was issued, for a task's entry when its time began and for its close
 * when it ended.
 */
export interface FrameBodies {
  readonly envelope: EnvelopeBody;
  /** What a run of saved tasks is given in place of an envelope. */
  readonly run: SavedRunBody;
  readonly discovery: DiscoveryBody;
  readonly open: OpenBody;
  readonly enter: Recorded<"enter">;
  readonly result: ResultBody;
  readonly close: Recorded<"close">;
  readonly message: MessageBody;
  readonly retry: RetryBody;
}

export type FrameKind = keyof FrameBodies;
