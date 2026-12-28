import type { Usage } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";

import type { Budget } from "../turn/budget.js";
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
