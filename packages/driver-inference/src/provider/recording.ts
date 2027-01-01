import { addAbortListener } from "node:events";
import { setTimeout as wait } from "node:timers/promises";

import { type AssistantMessage, isContextOverflow, isRetryableAssistantError } from "@earendil-works/pi-ai";

import { codes, type JsonObject, QuasitError } from "@quasit/core";

import type { ModelRecorder, ModelRequest, ResponseBounds, SendRequest } from "../driver/recorder.js";

import { authError } from "./auth.js";
import type { ProviderFailure } from "./codex-errors.js";
import { collectResponse } from "./collect.js";
import { modelRequest } from "./model-request.js";
import {
  failRecording,
  inspectError,
  type Observation,
  type Recording,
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

interface Receiving {
  bounds: ResponseBounds;
  signal: AbortSignal;
  onTokens: ((tokens: number) => void) | undefined;
}

/** What the collected response does not hold of its stream. */
interface Seen {
  recovery: AnswerFailure["recovery"];
  broken?: { error: unknown };
}

async function* observed(
  observation: Observation,
  { model, context, attempt }: Exchange,
  { signal, onTokens }: Receiving,
  seen: Seen,
) {
  const options = attemptOptions({ ...attempt, options: { ...attempt.options, signal } });
  try {
    for await (const event of observation.stream(model, context, options)) {
      // At once, since the answer can still be refused.
      if (event.type === "done") {
        attempt.reservation?.report(event.message.usage, onTokens);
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

async function receive(observation: Observation, exchange: Exchange, receiving: Receiving): Promise<RecordedAnswer> {
  const { attempt } = exchange;
  const { bounds, signal } = receiving;
  const seen: Seen = { recovery: "none" };
  checkStopped(observation, attempt);
  const events = observed(observation, exchange, receiving, seen);
  const response = await untilAbandoned(collectResponse(events, bounds), signal).catch((error: unknown) => {
    checkStopped(observation, attempt);
    throw error instanceof ResponseError && error.reason === "source" && seen.broken ? seen.broken.error : error;
  });
  checkStopped(observation, attempt);
  if (response.stopReason === "aborted") {
    throw new ResponseError("incomplete");
  }
  if (response.stopReason !== "error") {
    return response;
  }
  // Pi answers so too when it could not send, such as without credentials. That is no answer to keep.
  if (!attempt.reservation?.sent) {
    throw observation.failure === "auth" ? authError() : new QuasitError(codes.provider, "Model request was not sent");
  }
  return { ...response, failure: { category: observation.failure ?? "other", recovery: seen.recovery } };
}

/** Send the request once, unless the turn has ended already. `stop` ends it, and is aborted if it fails. */
function sender(observation: Observation, bounds: ResponseBounds, exchange: Exchange, stop: AbortController) {
  const { options, reservation } = exchange.attempt;
  let called = false;
  return async (onTokens?: (tokens: number) => void): Promise<RecordedAnswer> => {
    if (called) {
      const error = new Error("A model request can be sent only once");
      failRecording(observation, error);
      throw error;
    }
    called = true;
    const signal = options?.signal ? AbortSignal.any([options.signal, stop.signal]) : stop.signal;
    try {
      return await receive(observation, exchange, { bounds, signal, onTokens });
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

/** The recorder can keep its answer and `send`. The answer is copied at once, and `send` works no more after it. */
async function acceptedAnswer(recorder: ModelRecorder, request: ModelRequest, send: SendRequest) {
  let settled = false;
  const sendWhileOpen: SendRequest = onTokens =>
    settled ? Promise.reject(new Error("A model request can be sent only while it is being recorded")) : send(onTokens);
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
    const answer = await acceptedAnswer(recorder, request, onTokens => {
      const answered = send(onTokens) as Promise<unknown> as Promise<JsonObject>;
      sent.push(answered);
      return answered;
    });
    await nextMillisecond();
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
