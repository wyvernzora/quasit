import type { AgentSession } from "@earendil-works/pi-coding-agent";

import { codes, type compileSchema, QuasitError } from "@quasit/core";

import { type Limits } from "../driver/limits.js";
import { type Result } from "../driver/result.js";
import type { SessionRequests } from "../provider/requests.js";
import type { Turn, BoundOptions } from "../driver/runtime.js";
import { isProviderAuthFailure } from "../provider/auth.js";

import { createBudget } from "./budget.js";
import { reminder } from "./submission.js";
import { createTools } from "./tools.js";
import { installHooks } from "./hooks.js";

function authError() {
  return new QuasitError(codes.provider, "Provider authentication failed. Check the provider credentials.");
}

/**
 * Drive a single prompt through Pi, including any structured corrections.
 * Reuse the conversation for retries and restore the previous hooks before returning.
 */
export async function runTurn(
  session: AgentSession,
  requests: SessionRequests,
  options: BoundOptions,
  limits: Limits,
  validators: Map<string, ReturnType<typeof compileSchema>>,
  turn: Turn,
): Promise<Result> {
  const { autoCompactionEnabled } = session;
  // Pi otherwise runs a threshold summary even after a terminating tool.
  // Re-enable preflight compaction for the next explicit prompt.
  function finish() {
    if (autoCompactionEnabled) session.setAutoCompactionEnabled(false);
  }
  const { signal, outputSchema } = turn;
  const budget = createBudget(limits, turn.update, () => {
    finish();
    void session.abort();
  });
  const loadout = createTools(options, validators, turn, budget, finish);
  const instructions = [
    options.instructions ?? "Complete the requested task.",
    outputSchema !== undefined ? reminder : "",
  ]
    .join("\n")
    .trim();
  const { cleanup, usage, observer } = installHooks(session, requests, turn, budget, loadout, instructions);
  try {
    turn.invocation?.recordMessage?.({ role: "system", text: instructions });
    let prompt = turn.prompt;
    for (;;) {
      turn.checkDeadline();
      budget.requireTurn();
      turn.invocation?.recordMessage?.({ role: "user", text: prompt });
      await session.prompt(prompt, { expandPromptTemplates: false });
      signal.throwIfAborted();
      budget.checkFailure();
      const { last, submitted } = loadout;
      if (submitted) return { type: "structured", output: structuredClone(submitted), ...usage.summary() };
      if (last?.stopReason === "error") {
        if (observer.failure === "model")
          throw new QuasitError(
            codes.unavailable,
            "Model unavailable at the provider. Check the model ID and account access.",
          );
        if (observer.failure === "auth") throw authError();
      }
      if (last?.stopReason !== "stop") throw new QuasitError(codes.provider, "Model did not complete the turn");
      if (outputSchema === undefined)
        return {
          type: "text",
          ...usage.summary(),
          text: last.content
            .filter(c => c.type === "text")
            .map(c => c.text)
            .join(""),
        };

      prompt = reminder;
    }
  } catch (error) {
    signal.throwIfAborted();
    if (isProviderAuthFailure(error)) {
      turn.providerAuthFailure?.();
      throw budget.failure ?? authError();
    }
    throw (
      budget.failure ?? (error instanceof QuasitError ? error : new QuasitError(codes.provider, "Model request failed"))
    );
  } finally {
    cleanup();
  }
}
