import { isDeepStrictEqual } from "node:util";

import type { JsonObject } from "@quasit/core";

import type { ModelRecorder, ModelRequest, ModelTransport } from "../../src/driver/recorder.js";

import { generous } from "./response.js";

export const mismatch = new Error("connect ECONNREFUSED: the saved request differs");

/** Saved answers as the text a store would hold, with what a recorder was asked in each run. */
export class AnswerStore {
  readonly saved = new Map<number, string>();
  requests: ModelRequest[] = [];
  /** What each request that was sent told it used, by its number. */
  tokens: [attempt: number, tokens: number][] = [];

  /** `accept` stands for the write of an answer: it can wait or fail. */
  recorder(accept: () => Promise<void> = () => Promise.resolve(), transport?: ModelTransport): ModelRecorder {
    this.requests = [];
    this.tokens = [];
    return {
      bounds: generous,
      record: async (request, send) => {
        this.requests.push(request);
        const text = this.saved.get(request.attempt);
        if (text === undefined) {
          const answer = await send({
            onTokens: tokens => this.tokens.push([request.attempt, tokens]),
            ...(transport && { transport }),
          });
          await accept();
          this.saved.set(request.attempt, JSON.stringify({ request, answer }));
          return answer;
        }
        const entry = JSON.parse(text) as { request: ModelRequest; answer: JsonObject };
        if (!isDeepStrictEqual(entry.request, request)) {
          throw mismatch;
        }
        return entry.answer;
      },
    };
  }
}
