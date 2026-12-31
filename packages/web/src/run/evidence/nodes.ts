import type { ConversationMessage, Payload, TokenUsage } from "@quasit/api";

import type { Disclosed } from "./disclosed.js";

export interface TurnNode {
  readonly kind: "turn";
  readonly index: number;
  /** Counts every model request of the invocation, so a turn that was tried again has another. */
  readonly attempt: number;
  readonly messages: Disclosed<readonly ConversationMessage[]>;
}

export interface InvocationNode {
  readonly kind: "invocation";
  readonly path: string;
  /** The ID that the model gave the call. Absent when no model made it. */
  readonly callId?: string;
  readonly name: string;
  /** An `unfinished` one is still under way unless it is also `incomplete`. */
  readonly status: string;
  /** Evidence of it is missing or contradicts itself. */
  readonly incomplete?: true;
  readonly error?: string;
  readonly errorText?: Disclosed<string>;
  readonly input?: Payload;
  readonly output?: Payload;
  readonly retries: readonly { readonly attempt: number; readonly reason: string }[];
  /** Of its own requests. Absent when it is known to have made none. */
  readonly usage?: TokenUsage;
  readonly children: readonly (InvocationNode | TurnNode)[];
}

/** A run as far as its evidence shows it. */
export interface RunTree {
  readonly status: string;
  readonly incomplete?: true;
  readonly error?: string;
  /** Absent when the run is known to have asked no model. */
  readonly usage?: TokenUsage;
  readonly calls: readonly InvocationNode[];
}
