import { addAbortListener } from "node:events";

import { type AssistantMessage, isContextOverflow, isRetryableAssistantError, type Usage } from "@earendil-works/pi-ai";

import { codes, QuasitError } from "@quasit/core";

import type { ResponseBounds, SendOptions } from "../driver/recorder.js";

import { authError } from "./auth.js";
import type { ProviderFailure } from "./codex-errors.js";
import { collectResponse } from "./collect.js";
import { inspectError, type Observation, type Stream } from "./observation.js";
import { attemptOptions, type Attempt } from "./options.js";
import { type RecordedResponse, ResponseError } from "./response.js";

/** What a provider's error is to Pi, which can be both. */
export interface Recovery {
  overflow?: true;
  retryable?: true;
}

export interface AnswerFailure extends Recovery {
  category: ProviderFailure;
}

/** What a request never had of its provider, since no byte of it was sent or its answer was lost. */
type NoResponse = { unsent: "connection" } | { lost: true };

/** A finished response, with its classification if the provider ended it with an error. */
export type RecordedAnswer = { response: RecordedResponse; failure?: AnswerFailure } | NoResponse;

export interface Exchange {
  model: Parameters<Stream>[0];
  context: Parameters<Stream>[1];
  attempt: Attempt;
  summary: boolean;
}

const recoveryAfter = (message: AssistantMessage): Recovery => ({
  ...(isContextOverflow(message) && { overflow: true }),
  ...(isRetryableAssistantError(message) && { retryable: true }),
});

/** A cancelled or refused request ends as an error of its stream, and is not an answer of the provider. */
export function checkStopped({ turn, budget }: Observation, { options }: Attempt) {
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

interface Receiving extends Pick<SendOptions, "onTokens"> {
  bounds: ResponseBounds;
  signal: AbortSignal;
}

/** What the collected response does not hold of its stream. */
interface Seen {
  recovery: Recovery;
  broken?: { error: unknown };
}

/** The counts of an answer that was lost are those until then, and no total. */
function knownUsage(usage: Usage, { transport }: Attempt) {
  const known: Partial<Usage> = { ...usage };
  if (transport?.end() === "lost") {
    delete known.totalTokens;
  }
  return known;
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
        attempt.reservation?.report(knownUsage(event.error.usage, attempt));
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

/** What is kept in place of a response that the host's transport did not bring. Throws what the host refused with. */
function noResponse({ transport }: Attempt): NoResponse | undefined {
  const end = transport?.end();
  if (typeof end === "object") {
    throw end.refusal;
  }
  if (end === "unsent") {
    return { unsent: "connection" };
  }
  return end === "lost" ? { lost: true } : undefined;
}

/** A stream that failed or ended early gives no response. What it met may be the end of the host's transport. */
function withoutResponse(error: unknown, attempt: Attempt, { broken }: Seen): NoResponse {
  const isCutOff = error instanceof ResponseError && (error.reason === "source" || error.reason === "incomplete");
  const end = isCutOff ? noResponse(attempt) : undefined;
  if (end) {
    return end;
  }
  throw isCutOff && broken ? broken.error : error;
}

/** Pi also answers with an error when it could not send, such as without credentials. That is no answer to keep. */
function checkSent({ failure }: Observation, { reservation, transport }: Attempt) {
  if (!reservation?.sent || transport?.end() === "unasked") {
    throw failure === "auth" ? authError() : new QuasitError(codes.provider, "Model request was not sent");
  }
}

/** Send the request and wait for what becomes of it. A stop under way comes before all else. */
export async function receive(
  observation: Observation,
  exchange: Exchange,
  receiving: Receiving,
): Promise<RecordedAnswer> {
  const { attempt } = exchange;
  const { bounds, signal } = receiving;
  const seen: Seen = { recovery: {} };
  checkStopped(observation, attempt);
  const events = observed(observation, exchange, receiving, seen);
  const ended = await untilAbandoned(collectResponse(events, bounds), signal).catch((error: unknown) => ({ error }));
  checkStopped(observation, attempt);
  if ("error" in ended) {
    return withoutResponse(ended.error, attempt, seen);
  }
  if (ended.stopReason === "aborted") {
    return withoutResponse(new ResponseError("incomplete"), attempt, seen);
  }
  if (ended.stopReason !== "error") {
    return { response: ended };
  }
  const cut = noResponse(attempt);
  if (cut) {
    return cut;
  }
  checkSent(observation, attempt);
  return { response: ended, failure: { category: observation.failure ?? "other", ...seen.recovery } };
}
