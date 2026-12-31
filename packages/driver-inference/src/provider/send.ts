import { type AssistantMessageEvent, lazyStream } from "@earendil-works/pi-ai";

import { providerAttempt } from "./attempt.js";
import { checkRecording, failRecording, inspectError, type Observation, record, type Stream } from "./observation.js";
import { attemptOptions, type Attempt } from "./options.js";
import { recordedStream } from "./recording.js";

type StreamArguments = Parameters<Stream>;

export function sendObserved(
  observation: Observation,
  model: StreamArguments[0],
  context: StreamArguments[1],
  options: StreamArguments[2],
) {
  observation.failure = undefined;
  const codex = model.api === "openai-codex-responses";
  const { stream, recorder, compacting: summary } = observation;
  checkRecording(observation);
  beginAttempt(observation);
  const attempt = attemptFor(observation, options, codex);
  const { reservation } = attempt;
  const request = () => stream(model, context, attemptOptions(attempt));
  if (!summary && !reservation && !recorder) {
    return request();
  }
  const answer = () =>
    recorder ? recordedStream(observation, recorder, { model, context, attempt, summary }) : Promise.resolve(request());

  // Observe terminal events before Pi combines summaries or discards failed attempts.
  return lazyStream(
    model,
    answer,
    {
      onEvent(event) {
        // A recorded attempt reports its own usage, which an error made for Pi does not have.
        observeEvent(observation, recorder ? undefined : reservation, summary, event);
      },
    },
    options?.signal,
  );
}

function beginAttempt(observation: Observation) {
  const { turn, budget, compacting, recorder } = observation;
  try {
    turn.checkDeadline();
    budget.checkFailure();
    if (compacting) {
      budget.requireTurn();
    } else {
      budget.beginRequest();
    }
  } catch (error) {
    if (recorder) {
      failRecording(observation, error);
    }
    throw error;
  }
}

function attemptFor(observation: Observation, options: StreamArguments[2], codex: boolean): Attempt {
  const { turn, budget } = observation;
  return {
    options,
    codex,
    reservation: turn.invocation && providerAttempt(turn.invocation, budget),
    transform: options?.transformHeaders,
    checkDeadline: () => {
      turn.checkDeadline();
    },
    record: category => {
      record(observation, category);
    },
  };
}

function observeEvent(
  observation: Observation,
  reservation: Attempt["reservation"],
  summary: boolean,
  event: AssistantMessageEvent,
) {
  const { budget, reportUsage } = observation;
  if (summary && "delta" in event && !budget.failure) {
    budget.stream(event.delta);
  }
  if (event.type !== "done" && event.type !== "error") {
    return;
  }
  const message = event.type === "done" ? event.message : event.error;
  reservation?.report(message.usage);
  if (!summary) {
    return;
  }
  if (event.type === "error") {
    inspectError(observation, message.errorMessage);
  }
  reportUsage(message.usage);
  budget.endMessage(JSON.stringify(message.content), 0);
}
