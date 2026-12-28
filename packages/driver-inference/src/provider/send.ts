import { type AssistantMessageEvent, lazyStream } from "@earendil-works/pi-ai";

import { providerAttempt } from "./attempt.js";
import { inspectError, type Observation, record, type Stream } from "./observation.js";
import { attemptOptions, type Attempt } from "./options.js";

type StreamArguments = Parameters<Stream>;

export function sendObserved(
  observation: Observation,
  model: StreamArguments[0],
  context: StreamArguments[1],
  options: StreamArguments[2],
) {
  observation.failure = undefined;
  const codex = model.api === "openai-codex-responses";
  const { turn, budget, stream } = observation;
  turn.checkDeadline();
  budget.checkFailure();
  const attempt = attemptFor(observation, options, codex);
  const { reservation } = attempt;
  const request = () => stream(model, context, attemptOptions(attempt));
  const summary = observation.compacting;
  if (summary) {
    budget.requireTurn();
  } else {
    budget.beginRequest();
  }
  if (!summary && !reservation) {
    return request();
  }

  // Observe terminal events before Pi combines summaries or discards failed attempts.
  return lazyStream(
    model,
    () => Promise.resolve(request()),
    {
      onEvent(event) {
        observeEvent(observation, attempt, summary, event);
      },
    },
    options?.signal,
  );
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
  { reservation }: Attempt,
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
