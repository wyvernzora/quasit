import { codes, type JsonObject, QuasitError } from "@quasit/core";

import { type Result } from "../driver/result.js";
import type { Turn } from "../driver/runtime.js";
import { isProviderAuthFailure } from "../provider/auth.js";

import type { Budget } from "./budget.js";
import type { installHooks } from "./hooks/install.js";
import type { createTools } from "./tools/loadout.js";

type Loadout = ReturnType<typeof createTools>;
type Hooks = ReturnType<typeof installHooks>;

function authError() {
  return new QuasitError(codes.provider, "Provider authentication failed. Check the provider credentials.");
}

/** Undefined when the model must be reminded to submit. */
export function settledResult(loadout: Loadout, { usage, observer }: Hooks, outputSchema: JsonObject | undefined) {
  const { last, submitted } = loadout;
  if (submitted) {
    return { type: "structured", output: structuredClone(submitted), ...usage.summary() } satisfies Result;
  }
  if (last?.stopReason === "error") {
    throwProviderFailure(observer.failure);
  }
  if (last?.stopReason !== "stop") {
    throw new QuasitError(codes.provider, "Model did not complete the turn");
  }
  if (outputSchema === undefined) {
    return {
      type: "text",
      ...usage.summary(),
      text: last.content
        .filter(block => block.type === "text")
        .map(block => block.text)
        .join(""),
    } satisfies Result;
  }
  return undefined;
}

function throwProviderFailure(failure: Hooks["observer"]["failure"]) {
  if (failure === "model") {
    throw new QuasitError(
      codes.unavailable,
      "Model unavailable at the provider. Check the model ID and account access.",
    );
  }
  if (failure === "auth") {
    throw authError();
  }
}

export function turnFailure(error: unknown, turn: Turn, budget: Budget) {
  turn.signal.throwIfAborted();
  // What ended the turn for the host is none of the provider's or Pi's errors, whatever its text says.
  if (error !== budget.failure && isProviderAuthFailure(error)) {
    turn.providerAuthFailure?.();
    return budget.failure ?? authError();
  }
  return (
    budget.failure ?? (error instanceof QuasitError ? error : new QuasitError(codes.provider, "Model request failed"))
  );
}
