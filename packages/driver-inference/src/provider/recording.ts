import { addAbortListener } from "node:events";
import { setTimeout as wait } from "node:timers/promises";

import { type AssistantMessage, isContextOverflow, isRetryableAssistantError } from "@earendil-works/pi-ai";

import type { ProviderFailure } from "./codex-errors.js";
import { collectResponse, type ResponseBounds } from "./collect.js";
import { type ModelRequest, modelRequest } from "./model-request.js";
import {
  checkRecording,
  failRecording,
  inspectError,
  type Observation,
  recordingError,
  type Stream,
} from "./observation.js";
import { attemptOptions, type Attempt } from "./options.js";
import { replayResponse } from "./replay.js";
import { type RecordedResponse, ResponseError } from "./response.js";

/** What Pi does after a failed answer, by a text it recognizes. The provider's own text is never kept. */
const recoveries = {
  retry: "Service unavailable",
  compact: "context_length_exceeded",
  none: "Model request failed",
};

export interface AnswerFailure {
  category: ProviderFailure;
  recovery: keyof typeof recoveries;
}

/** A finished response, with its classification if the provider ended it with an error. */
export type RecordedAnswer = RecordedResponse & { failure?: AnswerFailure };

export interface Recorder {
  path: string;
  /** The number the next request gets. It starts at zero with the invocation. */
  nextAttempt: number;
  bounds: ResponseBounds;
  /**
   * Resolve with the saved answer to the request. Without one, call `send` once and resolve with its answer after that
   * is saved. Reject if the saved request differs, or if anything cannot be read or saved. It must settle by itself
   * when the run is cancelled, since Pi waits for it.
   */
  record(request: ModelRequest, send: () => Promise<RecordedAnswer>): Promise<RecordedAnswer>;
}

export interface Exchange {
  model: Parameters<Stream>[0];
  context: Parameters<Stream>[1];
  attempt: Attempt;
  summary: boolean;
}

function recoveryAfter(message: AssistantMessage): AnswerFailure["recovery"] {
  if (isContextOverflow(message)) {
    return "compact";
  }
  return isRetryableAssistantError(message) ? "retry" : "none";
}

/** A cancelled or refused request ends as an error of its stream, and is not an answer of the provider. */
function checkStopped({ turn, budget }: Observation, { options }: Attempt) {
  turn.checkDeadline();
  budget.checkFailure();
  options?.signal?.throwIfAborted();
}

/** How long an aborted request has to end by itself and tell its usage, which is lost once the session closes. */
const abortGraceMs = 1000;

/** Settle with the work, or soon after the signal aborts if the work does not end on it. */
async function untilAbandoned<T>(work: Promise<T>, signal: AbortSignal) {
  const abandoned = Promise.withResolvers<never>();
  let timer: NodeJS.Timeout | undefined;
  const listener = addAbortListener(signal, () => {
    timer = setTimeout(() => {
      abandoned.reject(signal.reason);
    }, abortGraceMs);
  });
  try {
    return await Promise.race([work, abandoned.promise]);
  } finally {
    clearTimeout(timer);
    listener[Symbol.dispose]();
  }
}

async function receive(observation: Observation, bounds: ResponseBounds, exchange: Exchange, signal: AbortSignal) {
  const { model, context, attempt } = exchange;
  const seen: { recovery: AnswerFailure["recovery"]; broken?: { error: unknown } } = { recovery: "none" };
  checkStopped(observation, attempt);
  const options = attemptOptions({ ...attempt, options: { ...attempt.options, signal } });
  const events = observation.stream(model, context, options);
  async function* observed() {
    try {
      for await (const event of events) {
        // At once, since the answer can still be refused.
        if (event.type === "done") {
          attempt.reservation?.report(event.message.usage);
        }
        if (event.type === "error") {
          attempt.reservation?.report(event.error.usage);
          inspectError(observation, event.error.errorMessage);
          seen.recovery = recoveryAfter(event.error);
        }
        yield event;
      }
    } catch (error) {
      seen.broken = { error };
      throw error;
    }
  }
  const response = await untilAbandoned(collectResponse(observed(), bounds), signal).catch((error: unknown) => {
    checkStopped(observation, attempt);
    throw error instanceof ResponseError && error.reason === "source" && seen.broken ? seen.broken.error : error;
  });
  checkStopped(observation, attempt);
  if (response.stopReason === "aborted") {
    throw new ResponseError("incomplete");
  }
  return response.stopReason === "error"
    ? { ...response, failure: { category: observation.failure ?? "other", recovery: seen.recovery } }
    : response;
}

/** Send the request once, unless the recording has failed already. `stop` ends it, and is aborted if it fails. */
function sender(observation: Observation, bounds: ResponseBounds, exchange: Exchange, stop: AbortController) {
  const { options, reservation } = exchange.attempt;
  let called = false;
  return async (): Promise<RecordedAnswer> => {
    checkRecording(observation);
    if (called) {
      const error = new Error("A model request can be sent only once");
      failRecording(observation, error);
      throw error;
    }
    called = true;
    const signal = options?.signal ? AbortSignal.any([options.signal, stop.signal]) : stop.signal;
    try {
      return await receive(observation, bounds, exchange, signal);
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

function deliver(observation: Observation, { failure, ...response }: RecordedAnswer) {
  // Not `record`, which would count an old credential failure as a new one.
  observation.failure = failure?.category;
  return replayResponse({ ...response, timestamp: Date.now() }, failure && recoveries[failure.recovery]);
}

/** Give Pi an answer only once it is recorded. Whatever prevents that is kept for the host, and Pi gets a fixed text. */
export async function recordedStream(observation: Observation, recorder: Recorder, exchange: Exchange) {
  const { model, context, attempt, summary } = exchange;
  const stop = new AbortController();
  const send = sender(observation, recorder.bounds, exchange, stop);
  const sent: Promise<unknown>[] = [];
  try {
    const place = { path: recorder.path, attempt: recorder.nextAttempt++, provider: model.provider, model: model.id };
    const request = modelRequest({ ...place, summary }, context, attempt.options);
    const answer = await recorder.record(request, () => {
      const answered = send();
      sent.push(answered);
      return answered;
    });
    await nextMillisecond();
    checkRecording(observation);
    checkStopped(observation, attempt);
    return deliver(observation, answer);
  } catch (error) {
    failRecording(observation, error);
    stop.abort();
    // The session closes after Pi has its answer, and the usage of the request must come before that.
    await Promise.allSettled(sent);
    throw recordingError();
  }
}
