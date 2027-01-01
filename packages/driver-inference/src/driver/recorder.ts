import type { Invocation, Json, JsonObject } from "@quasit/core";

/** One request to a model as JSON data. Two requests that ask the model the same are deeply equal. All of it is private. */
export interface ModelRequest {
  /** Its number among the requests of its invocation, from zero. Summaries, repairs and retries count too. */
  attempt: number;
  provider: string;
  model: string;
  /** Whether it asks for a summary of the conversation. */
  summary: boolean;
  /** Only what the caller supplied: a default that the provider fills in is not here. */
  options: JsonObject;
  systemPrompt?: string;
  tools?: Json[];
  messages: Json[];
}

/** UTF-8 bytes of each delta, summed, and of the finished response as JSON text. */
export interface ResponseBounds {
  maxDeltaBytes: number;
  maxResponseBytes: number;
}

/**
 * How a request that went by a host's transport ended: it was never asked of it, no byte of it was sent, its answer
 * came, or its answer was lost after it was sent. A refusal is the host's own, before the first byte.
 */
export type TransportEnd = "unasked" | "unsent" | "answered" | "lost" | { readonly refusal: Error };

/** A host's own way to the provider for one request. */
export interface ModelTransport {
  /** Called once the credentials are in the headers. A provider's library that asks twice has to be refused then. */
  readonly fetch: typeof globalThis.fetch;
  /** Asked once the provider's library has said that the request ended in an error. */
  readonly end: () => TransportEnd;
}

export interface SendOptions {
  /**
   * Hears what the request used, at most once and before `send` settles, also if it then rejects because the run was
   * stopped. It hears nothing when the use is not wholly known, as after an error of the provider.
   */
  readonly onTokens?: (tokens: number) => void;
  /** Without one the request goes as it would without a recorder, and every error is taken for the provider's. */
  readonly transport?: ModelTransport;
}

/**
 * Ask the provider, which is when credentials are read and the request is reserved. The answer is private and only this
 * driver reads it.
 */
export type SendRequest = (options?: SendOptions) => Promise<JsonObject>;

/** Holds each answer back from the conversation of one invocation until the host has accepted it. */
export interface ModelRecorder {
  readonly bounds: ResponseBounds;
  /**
   * Called for one request at a time. Resolve with the saved answer to the request, which reserves nothing and reports
   * no usage event. Without one, call `send` once and resolve with its answer after that is saved. Reject if the saved
   * request differs, or if anything cannot be read or saved: the task then fails with that error and asks nothing more.
   * That error can hold what an adapter threw and so the prompt: do not log it. Once this has settled, `send` refuses.
   * It must settle by itself when the run is cancelled, since the session waits for it.
   */
  record(request: ModelRequest, send: SendRequest): Promise<JsonObject>;
}

/** An invocation whose host may record its model requests. Without a recorder each answer is used as it arrives. */
export interface InferenceInvocation extends Invocation {
  readonly recorder?: ModelRecorder;
}
