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
 * Ask the provider, which is when credentials are read and the request is reserved. `onTokens` hears what the request
 * used, at most once and before this settles, also if it then rejects because the run was stopped. It hears nothing
 * when the use is not wholly known, as after an error of the provider. The answer is private and only this driver reads
 * it.
 */
export type SendRequest = (onTokens?: (tokens: number) => void) => Promise<JsonObject>;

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
