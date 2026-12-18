import type { Peer, SessionOptions, Result } from "@quasit/protocol";

import { runPrompt, type Prompt } from "./prompt.js";
import { closed, type Tool, type ActiveTurns } from "./callbacks.js";

export type SessionConfig = Omit<SessionOptions, "tools"> & { tools?: readonly Tool[] };

export interface Session {
  readonly id: string;
  prompt(input: Prompt): Promise<Result>;
  cancel(): Promise<void>;
  close(): Promise<void>;
}

export async function openSession(
  peer: Peer,
  active: ActiveTurns,
  { tools = [], ...config }: SessionConfig,
): Promise<Session> {
  const descriptors = tools.map(({ name, description, inputSchema }) => ({
    name,
    description,
    inputSchema,
  }));
  const { sessionId } = await peer.call("session/new", { ...config, tools: descriptors });
  const byName = new Map(tools.map(tool => [tool.name, tool]));
  let disposed = false;

  async function cancel() {
    const turn = active.get(sessionId);
    if (!turn) return;
    turn.controller.abort();
    await peer.call("session/cancel", { sessionId, turnId: turn.turnId });
  }
  return {
    id: sessionId,
    async prompt(input) {
      if (disposed) throw closed();
      return runPrompt(
        { peer, active, sessionId, tools: byName, timeoutMs: config.timeoutMs ?? 1800000, cancel },
        input,
      );
    },
    cancel,
    async close() {
      if (disposed) return;
      disposed = true;
      active.get(sessionId)?.controller.abort();
      if (!peer.signal.aborted) await peer.call("session/close", { sessionId });
    },
  };
}
