import type { AgentSession } from "@earendil-works/pi-coding-agent";

import { codes, QuasitError } from "@quasit/core";

import type { SessionRequests } from "../provider/requests.js";
import type { Turn } from "../driver/runtime.js";

import { toolMessage } from "./messages.js";
import { createUsage } from "./usage.js";
import type { Budget } from "./budget.js";
import type { createTools } from "./tools.js";

/**
 * Bind one turn’s tools, instructions and accounting to a reusable Pi session.
 * Call the returned cleanup function in a finally block before the next prompt.
 */
export function installHooks(
  session: AgentSession,
  requests: SessionRequests,
  turn: Turn,
  budget: Budget,
  loadout: ReturnType<typeof createTools>,
  instructions: string,
) {
  const { signal, update } = turn;
  const { tools, declarations, inspect } = loadout;
  const { agent, autoCompactionEnabled } = session;
  const prepare = agent.prepareRequest;
  const transform = agent.transformContext;
  // Keep Pi's context projection and compaction while replacing the instructions and tools per request.
  agent.prepareRequest = async (request, abort) => {
    turn.checkDeadline();
    budget.requireTurn();
    const base = await prepare?.(request, abort);
    return { ...base, context: { ...(base?.context ?? request.context), tools } };
  };
  agent.transformContext = async (messages, abort) => {
    const base = transform ? await transform(messages, abort) : messages;
    return [
      { role: "system", content: instructions, toolsAdded: declarations, timestamp: Date.now() },
      ...base.filter(m => m.role !== "system"),
    ];
  };
  const usage = createUsage(turn);
  const observer = requests.observe(turn, budget, usage.report);
  const active = () => !signal.aborted && !budget.failure;
  const unsubscribe = agent.subscribe(event => {
    // A streamed overrun stops execution, but Pi can still report the attempt's usage.
    if (signal.aborted) return;
    if (event.type === "message_end" && event.message.role === "assistant") {
      if (event.message.stopReason === "error") observer.inspectError(event.message.errorMessage);
      if (!budget.failure) inspect(event.message);
      usage.report(event.message.usage);
    }
    if (budget.failure) return;
    if (event.type === "message_update" && "delta" in event.assistantMessageEvent) {
      if (!budget.stream(event.assistantMessageEvent.delta)) return;
      if (event.assistantMessageEvent.type === "text_delta")
        update({ type: "text", delta: event.assistantMessageEvent.delta });
    }
    if (event.type === "message_end" && event.message.role === "toolResult") {
      // Pi emits this for both successful tools and errors it creates before execute().
      for (const block of event.message.content) budget.count(block.type === "text" ? block.text : block.data);
      if (active()) turn.invocation?.recordMessage?.(toolMessage(event.message));
    }
  });
  const unsubscribeSession = session.subscribe(event => {
    if (!active()) return;
    if (event.type === "auto_retry_start" || event.type === "summarization_retry_attempt_start")
      update({ type: "retry", reason: "provider" });
    if (event.type === "compaction_end") observer.setCompacting(false);
    if (event.type === "compaction_start") {
      // Pi invokes listeners synchronously. Abort through the turn's normal
      // failure path without throwing back into its compaction lifecycle.
      try {
        turn.checkDeadline();
        budget.requireTurn();
      } catch (error) {
        if (active())
          budget.fail(error instanceof QuasitError ? error : new QuasitError(codes.internal, "Compaction failed"));
        return;
      }
      observer.setCompacting(true);
      update({ type: "retry", reason: "compaction" });
    }
  });
  const abort = () => {
    void session.abort();
  };
  signal.addEventListener("abort", abort, { once: true });
  function cleanup() {
    signal.removeEventListener("abort", abort);
    unsubscribe();
    unsubscribeSession();
    observer.restore();
    if (session.autoCompactionEnabled !== autoCompactionEnabled)
      session.setAutoCompactionEnabled(autoCompactionEnabled);
    if (prepare) agent.prepareRequest = prepare;
    else delete agent.prepareRequest;
    if (transform) agent.transformContext = transform;
    else delete agent.transformContext;
  }
  return { cleanup, usage, observer };
}
