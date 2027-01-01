import type { Usage } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";

import { codes, QuasitError } from "@quasit/core";

import type { Budget } from "../turn/budget.js";
import type { ModelRecorder } from "../driver/recorder.js";
import type { Turn } from "../driver/runtime.js";

import { isProviderAuthFailure } from "./auth.js";
import type { ProviderFailure } from "./codex-errors.js";

export type Stream = ModelRuntime["streamSimple"];

export interface Observation {
  turn: Turn;
  budget: Budget;
  reportUsage: (usage: Usage) => void;
  stream: Stream;
  compacting: boolean;
  failure: ProviderFailure | undefined;
  /** Records each answer before Pi gets it. Without one, Pi reads the provider's stream. */
  recording: Recording | undefined;
}

export interface Recording {
  readonly recorder: ModelRecorder;
  /** The number the next request gets, over every turn of the session. */
  nextAttempt: number;
}

/** Pi turns every error into a message, so the turn ends here and keeps the original for the host. */
export function failRecording({ budget }: Observation, error: unknown) {
  budget.fail(error instanceof Error ? error : new Error("Model answer was not recorded", { cause: error }));
}

/** The text reaches Pi, which must neither retry nor compact after it. */
export function recordingError() {
  return new QuasitError(codes.internal, "Model answer was not recorded");
}

export function checkRecording({ budget }: Observation) {
  if (budget.failure) {
    throw recordingError();
  }
}

export function record(observation: Observation, category: ProviderFailure | undefined) {
  observation.failure = category;
  if (observation.failure === "auth") {
    observation.turn.providerAuthFailure?.();
  }
}

// Pi also emits credential failures before dispatch. Only interpret flattened
// messages when the adapter hasn't already classified the provider response.
export function inspectError(observation: Observation, message: unknown) {
  if (!observation.failure && isProviderAuthFailure(message)) {
    record(observation, "auth");
  }
}
