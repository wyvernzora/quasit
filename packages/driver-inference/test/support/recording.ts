import { isDeepStrictEqual } from "node:util";

import type { ModelRequest } from "../../src/provider/model-request.js";
import type { RecordedAnswer, Recorder } from "../../src/provider/recording.js";

import { generous } from "./response.js";

export const mismatch = new Error("connect ECONNREFUSED: the saved request differs");

/** Saved answers as the text a store would hold, with what a recorder was asked in each run. */
export class AnswerStore {
  readonly saved = new Map<number, string>();
  requests: ModelRequest[] = [];

  /** `accept` stands for the write of an answer: it can wait or fail. */
  recorder(accept: () => Promise<void> = () => Promise.resolve()): Recorder {
    this.requests = [];
    return {
      path: "0/1",
      nextAttempt: 0,
      bounds: generous,
      record: async (request, send) => {
        this.requests.push(request);
        const text = this.saved.get(request.attempt);
        if (text === undefined) {
          const answer = await send();
          await accept();
          this.saved.set(request.attempt, JSON.stringify({ request, answer }));
          return answer;
        }
        const entry = JSON.parse(text) as { request: ModelRequest; answer: RecordedAnswer };
        if (!isDeepStrictEqual(entry.request, request)) {
          throw mismatch;
        }
        return entry.answer;
      },
    };
  }
}
