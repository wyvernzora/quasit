import type { Usage } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";

import { codes, QuasitError } from "@quasit/core";

import type { Budget } from "../turn/budget.js";
import type { Turn } from "../driver/runtime.js";

import { isProviderAuthFailure } from "./auth.js";
import type { ProviderFailure } from "./codex-errors.js";
import type { Recorder } from "./recording.js";

export type Stream = ModelRuntime["streamSimple"];

export interface Observation {
  turn: Turn;
  budget: Budget;
  reportUsage: (usage: Usage) => void;
  stream: Stream;
  compacting: boolean;
  failure: ProviderFailure | undefined;
  /** Records each answer before Pi gets it. Without one, Pi reads the provider's stream. */
  recorder?: Recorder;
  /** With a recorder, the first error that left a request unsent or its answer unrecorded. The turn cannot go on. */
  fatal?: { readonly error: unknown };
}

/** Pi turns every error into a message, so the host reads the original here. */
export function failRecording(observation: Observation, error: unknown) {
  observation.fatal ??= { error };
}

/** The text reaches Pi, which must neither retry nor compact after it. */
export function recordingError() {
  return new QuasitError(codes.internal, "Model answer was not recorded");
}

export function checkRecording(observation: Observation) {
  if (observation.fatal) {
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
