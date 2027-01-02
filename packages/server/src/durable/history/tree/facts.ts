import type { Json, RecordedMessage, RunOutcome, RunSummary, TokenUsage } from "@quasit/core";

import type { OpenBody } from "../../frames/kinds.js";
import type { ModelAsk } from "../../frames/model.js";

/** Content, with whether it may be shown to people. The saved steps hold it either way. */
export type Restricted<T> =
  { readonly captured: true; readonly value: T } | { readonly captured: false; readonly value?: T };

interface Fact {
  /** The place of the invocation in its run, which also says who called it. */
  readonly path: string;
  /** Epoch milliseconds. */
  readonly at: number;
}

export interface InvocationFact extends Fact {
  readonly type: "invocation";
  /** The ID that the model gave the tool call. Absent when no model made the call. */
  readonly callId?: string;
  readonly name: string;
  /** Exactly what was called, if the run knows it by more than its name. */
  readonly target?: NonNullable<OpenBody["target"]>;
  readonly driver: string;
  readonly input?: Restricted<Json>;
  /** Something outside of the run may have changed by it, and nobody knows whether it did. */
  readonly uncertainEffect?: true;
}

/** What one model request used. Without `usage` that is unknown, which is not zero. */
export interface AttemptUsage {
  /** Counts every model request of the invocation from zero, through all of its turns. */
  readonly attempt: number;
  readonly usage?: TokenUsage;
}

export interface TurnFact extends Fact, AttemptUsage {
  readonly type: "turn";
  /** From zero within the invocation. */
  readonly index: number;
  /** An answer among them can state its usage too, which is shown with it but not counted. */
  readonly messages: Restricted<readonly RecordedMessage[]>;
}

/** Its attempt is the one that the retry leads to. It has the usage only if no turn tells of that attempt. */
export interface RetryFact extends Fact, AttemptUsage {
  readonly type: "retry";
  readonly reason: NonNullable<ModelAsk["retry"]>;
}

export interface CloseFact extends Pick<Fact, "path"> {
  readonly type: "close";
  /** Absent if nothing recorded says when it ended. */
  readonly at?: number;
  readonly status: RunOutcome;
  /** The code of the failure. */
  readonly error?: string;
  readonly output?: Restricted<Json>;
  /** What a host tool reported with its failure. */
  readonly errorText?: Restricted<string>;
}

/** What is known of a run, in the order in which the work was issued. */
export type RunFact = InvocationFact | TurnFact | RetryFact | CloseFact;

export interface RootSummary extends RunSummary {
  /** The code of the run's failure. */
  readonly error?: string;
  /** The facts are known not to be all, or not to fit each other. */
  readonly incomplete?: true;
}
