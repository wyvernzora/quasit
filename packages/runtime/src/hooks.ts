import type { AgentSession } from "@earendil-works/pi-coding-agent";

import type { Turn } from "./runtime.js";
import type { Budget } from "./budget.js";
import type { createTools } from "./tools.js";

export function installHooks(
  session: AgentSession,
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
  // Preserve Pi's context projection and compaction. Replace the executable
  // loadout and all provider-visible system/tool declarations on every request.
  agent.prepareRequest = async (request, abort) => {
    signal.throwIfAborted();
    budget.beginRequest();
    const base = await prepare?.(request, abort);
    return { ...base, context: { ...(base?.context ?? request.context), tools } };
  };
  agent.transformContext = messages =>
    Promise.resolve([
      { role: "system", content: instructions, toolsAdded: declarations, timestamp: Date.now() },
      ...messages.filter(m => m.role !== "system"),
    ]);
  const unsubscribe = agent.subscribe(event => {
    if (signal.aborted || budget.failure) return;
    if (event.type === "message_update" && "delta" in event.assistantMessageEvent) {
      if (!budget.stream(event.assistantMessageEvent.delta)) return;
      if (event.assistantMessageEvent.type === "text_delta")
        update({ type: "text", delta: event.assistantMessageEvent.delta });
    }
    if (event.type === "message_end" && event.message.role === "assistant") {
      inspect(event.message);
      const { input, output, cacheRead, cacheWrite } = event.message.usage;
      update({ type: "usage", input: input + cacheRead + cacheWrite, output });
    }
  });
  const unsubscribeSession = session.subscribe(event => {
    if (event.type === "auto_retry_start") update({ type: "retry", reason: "provider" });
    if (event.type === "compaction_start") update({ type: "retry", reason: "compaction" });
  });
  const abort = () => {
    void session.abort();
  };
  signal.addEventListener("abort", abort, { once: true });
  return () => {
    signal.removeEventListener("abort", abort);
    unsubscribe();
    unsubscribeSession();
    if (session.autoCompactionEnabled !== autoCompactionEnabled)
      session.setAutoCompactionEnabled(autoCompactionEnabled);
    if (prepare) agent.prepareRequest = prepare;
    if (transform) agent.transformContext = transform;
  };
}
