import type { AgentSession } from "@earendil-works/pi-coding-agent";

import type { compileSchema, JsonObject } from "@quasit/core";

import { type Limits } from "../driver/limits.js";
import { type Result } from "../driver/result.js";
import type { SessionRequests } from "../provider/requests.js";
import type { Turn, BoundOptions } from "../driver/runtime.js";

import { createBudget } from "./budget.js";
import { settledResult, turnFailure } from "./outcome.js";
import { reminder } from "./submission.js";
import { createTools } from "./tools/loadout.js";
import { installHooks } from "./hooks/install.js";

export interface BoundSession {
  session: AgentSession;
  requests: SessionRequests;
  options: BoundOptions;
  limits: Limits;
  validators: Map<string, ReturnType<typeof compileSchema>>;
}

/** Reuse the conversation for retries and restore the previous hooks before returning. */
export async function runTurn(bound: BoundSession, turn: Turn): Promise<Result> {
  const { session, requests, options, limits, validators } = bound;
  const finish = compactionStopper(session);
  const { signal, outputSchema } = turn;
  const budget = createBudget(limits, turn.update, () => {
    finish();
    void session.abort();
  });
  const loadout = createTools({ options, validators, turn, budget, finish });
  const instructions = instructionsFor(options, outputSchema);
  const hooks = installHooks({ session, requests, turn, budget, loadout, instructions });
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
      const result = settledResult(loadout, hooks, outputSchema);
      if (result) {
        return result;
      }
      prompt = reminder;
    }
  } catch (error) {
    throw turnFailure(error, turn, budget);
  } finally {
    hooks.cleanup();
  }
}

// Pi otherwise runs a threshold summary even after a terminating tool.
// Re-enable preflight compaction for the next explicit prompt.
function compactionStopper(session: AgentSession) {
  const { autoCompactionEnabled } = session;
  return function finish() {
    if (autoCompactionEnabled) {
      session.setAutoCompactionEnabled(false);
    }
  };
}

function instructionsFor(options: BoundOptions, outputSchema: JsonObject | undefined) {
  return [options.instructions ?? "Complete the requested task.", outputSchema !== undefined ? reminder : ""]
    .join("\n")
    .trim();
}
