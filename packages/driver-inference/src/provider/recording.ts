import { setTimeout as wait } from "node:timers/promises";

import type { JsonObject } from "@quasit/core";

import type { ModelRecorder, ModelRequest, ResponseBounds, SendOptions, SendRequest } from "../driver/recorder.js";

import { modelRequest } from "./model-request.js";
import { failRecording, type Observation, type Recording, recordingError } from "./observation.js";
import { checkStopped, type Exchange, receive, type RecordedAnswer, type Recovery } from "./receive.js";
import { replayResponse } from "./replay.js";
import type { RecordedResponse } from "./response.js";

/** What Pi does after a failed answer, by a text it recognizes. The provider's own text is never kept. */
const recoveries = {
  retry: "Service unavailable",
  compact: "context_length_exceeded",
  none: "Model request failed",
};

/** Pi's turns look for an overflow first, and its summaries only at whether the request can be tried again. */
function recoveryText({ overflow, retryable }: Recovery, summary: boolean) {
  if (overflow && !(summary && retryable)) {
    return recoveries.compact;
  }
  return retryable ? recoveries.retry : recoveries.none;
}

/** Send the request once, unless the turn has ended already. `stop` ends it, and is aborted if it fails. */
function sender(observation: Observation, bounds: ResponseBounds, exchange: Exchange, stop: AbortController) {
  const { options, reservation } = exchange.attempt;
  let called = false;
  return async ({ onTokens, transport }: SendOptions = {}): Promise<RecordedAnswer> => {
    if (called) {
      const error = new Error("A model request can be sent only once");
      failRecording(observation, error);
      throw error;
    }
    called = true;
    const signal = options?.signal ? AbortSignal.any([options.signal, stop.signal]) : stop.signal;
    try {
      const sent = { ...exchange, attempt: { ...exchange.attempt, transport } };
      return await receive(observation, sent, { bounds, signal, ...(onTokens && { onTokens }) });
    } catch (error) {
      // The recorder may wrap or hide it.
      failRecording(observation, error);
      // Leaving a Pi stream does not end its request.
      stop.abort();
      throw error;
    } finally {
      reservation?.report();
    }
  };
}

/** Pi orders its answers and compactions by their times, and a replay could give several the same millisecond. */
async function nextMillisecond() {
  const began = Date.now();
  while (Date.now() === began) {
    await wait(1);
  }
}

const noTokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 };

/** Pi asks again after this as after an error of the provider that can be retried. */
const unanswered = ({ api, provider, id }: Exchange["model"]): RecordedResponse => ({
  ...{ role: "assistant", api, provider, model: id, timestamp: Date.now(), durationMs: 0, stopReason: "error" },
  content: [],
  usage: { ...noTokens, cost: { ...noTokens, total: 0 } },
});

function deliver(observation: Observation, { model, summary }: Exchange, answer: RecordedAnswer) {
  if (!("response" in answer)) {
    observation.failure = "other";
    return replayResponse(unanswered(model), recoveries.retry);
  }
  const { response, failure } = answer;
  // Not `record`, which would count an old credential failure as a new one.
  observation.failure = failure?.category;
  return replayResponse({ ...response, timestamp: Date.now() }, failure && recoveryText(failure, summary));
}

/** The recorder can keep its answer and `send`. The answer is copied at once, and `send` works no more after it. */
async function acceptedAnswer(recorder: ModelRecorder, request: ModelRequest, send: SendRequest) {
  let settled = false;
  const sendWhileOpen: SendRequest = options =>
    settled ? Promise.reject(new Error("A model request can be sent only while it is being recorded")) : send(options);
  try {
    return structuredClone(await recorder.record(request, sendWhileOpen)) as unknown as RecordedAnswer;
  } finally {
    settled = true;
  }
}

/** Give Pi an answer only once it is recorded. Whatever prevents that is kept for the host, and Pi gets a fixed text. */
export async function recordedStream(observation: Observation, recording: Recording, exchange: Exchange) {
  const { model, context, attempt, summary } = exchange;
  const { recorder } = recording;
  const stop = new AbortController();
  const send = sender(observation, recorder.bounds, exchange, stop);
  const sent: Promise<unknown>[] = [];
  try {
    const place = { attempt: recording.nextAttempt++, provider: model.provider, model: model.id };
    const request = modelRequest({ ...place, summary }, context, attempt.options);
    const answer = await acceptedAnswer(recorder, request, options => {
      const answered = send(options) as Promise<unknown> as Promise<JsonObject>;
      sent.push(answered);
      return answered;
    });
    await nextMillisecond();
    checkStopped(observation, attempt);
    return deliver(observation, exchange, answer);
  } catch (error) {
    failRecording(observation, error);
    stop.abort();
    // The session closes after Pi has its answer, and the usage of the request must come before that.
    await Promise.allSettled(sent);
    throw recordingError();
  }
}
