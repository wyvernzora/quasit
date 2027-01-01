import type { CallOutcome, JsonObject, RequestResult } from "@quasit/core";

export const retryReasons = ["provider", "validation", "missing", "batch", "compaction"] as const;

/** What a request to a model asks that the one before it of the same invocation did not. */
export interface ModelAsk {
  /** Its number among the requests of its invocation, from zero. */
  readonly attempt: number;
  readonly provider: string;
  readonly model: string;
  /** Whether it asks for a summary of the conversation. */
  readonly summary: boolean;
  /** Why the driver asks again since the request before it. */
  readonly retry?: (typeof retryReasons)[number];
  /** Absent if it is that of the request before it. */
  readonly head?: {
    readonly options: JsonObject;
    readonly systemPrompt?: string;
    readonly tools?: readonly JsonObject[];
  };
  /** How many messages of the request before it this one begins with, whatever became of that. */
  readonly kept: number;
  /** Those that come after them. */
  readonly messages: readonly JsonObject[];
}

/** What the provider's library made of a request that the host let through to it. */
export type ModelAnswer =
  /** A whole answer of the provider. With a failure it is an error, of which no text is kept. */
  | {
      readonly response: JsonObject;
      readonly failure?: {
        readonly category: "auth" | "model" | "other";
        /** The request was larger than the model takes. */
        readonly overflow?: true;
        readonly retryable?: true;
      };
    }
  /** No byte of the request was sent, since there was no connection for it. */
  | { readonly unsent: "connection" }
  /** The request was sent and its answer broke off. Nothing of that is kept, and nobody knows what it used. */
  | { readonly lost: true };

export type AskBody = ModelAsk & { readonly at: number };

type Ended = Pick<RequestResult, "requests" | "usage"> & { readonly at: number };

/** What core records of an answer, and what the server adds to it. */
export type AnswerBody = Ended &
  (
    | { readonly status: "succeeded"; readonly output: ModelAnswer }
    | (Omit<Exclude<CallOutcome, { status: "succeeded" }>, "errorText"> & { readonly handedOff?: true })
  );
