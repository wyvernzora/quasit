import type { InvocationSummary, RecordedMessage, TokenUsage } from "@quasit/core";

import type { CloseFact, InvocationFact, RetryFact, RootSummary, TurnFact } from "./facts.js";

/** What the viewer may see now. Content that the run was not allowed to record stays hidden all the same. */
export interface Disclosure {
  readonly conversation: boolean;
  /** Inputs, outputs and the texts that tools report. */
  readonly payloads: boolean;
}

export type Disclosed<T> = { readonly value: T } | { readonly redacted: true };

export interface TurnNode extends Pick<TurnFact, "index" | "attempt" | "at"> {
  readonly kind: "turn";
  readonly messages: Disclosed<readonly RecordedMessage[]>;
}

export interface InvocationNode
  extends
    Pick<InvocationFact, "path" | "callId" | "name" | "target" | "driver" | "uncertainEffect">,
    Pick<CloseFact, "error"> {
  readonly kind: "invocation";
  /** An invocation without a recorded end is `unfinished`. It is still under way unless it is also `incomplete`. */
  readonly status: InvocationSummary["status"];
  readonly startedAt: number;
  /** Absent also of an invocation that ended, if nothing recorded says when. */
  readonly finishedAt?: number;
  /** Evidence of this invocation is missing or contradicts itself. */
  readonly incomplete?: true;
  readonly input?: Disclosed<NonNullable<InvocationFact["input"]>["value"]>;
  readonly output?: Disclosed<NonNullable<CloseFact["output"]>["value"]>;
  readonly errorText?: Disclosed<string>;
  readonly retries: readonly Pick<RetryFact, "attempt" | "at" | "reason">[];
  /** What its own attempts used, without its children's. Absent when it is known to have made none. */
  readonly usage?: TokenUsage;
  /** In the order of their first facts. */
  readonly children: readonly (InvocationNode | TurnNode)[];
}

export interface RunTree extends RootSummary {
  /** Evidence is missing or contradicts itself. Work that is still under way is not missing. */
  readonly incomplete?: true;
  /** What the run's attempts used, each counted once. Absent when it is known to have made none. */
  readonly usage?: TokenUsage;
  /** The root, and any invocation whose caller is unknown. */
  readonly calls: readonly InvocationNode[];
}
