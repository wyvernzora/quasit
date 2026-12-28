import type { TurnHooks } from "./listeners.js";

// Keep Pi's context projection and compaction while replacing the instructions and tools per request.
export function replaceRequestHooks({ session, turn, budget, loadout, instructions }: TurnHooks) {
  const { tools, declarations } = loadout;
  const { agent, autoCompactionEnabled } = session;
  const prepare = agent.prepareRequest;
  const transform = agent.transformContext;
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
      ...base.filter(message => message.role !== "system"),
    ];
  };
  return () => {
    if (session.autoCompactionEnabled !== autoCompactionEnabled) {
      session.setAutoCompactionEnabled(autoCompactionEnabled);
    }
    if (prepare) {
      agent.prepareRequest = prepare;
    } else {
      delete agent.prepareRequest;
    }
    if (transform) {
      agent.transformContext = transform;
    } else {
      delete agent.transformContext;
    }
  };
}
