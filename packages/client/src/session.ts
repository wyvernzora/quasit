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
  // Snapshot names and functions together, before the caller can reuse the tool list.
  const byName = new Map(tools.map(tool => [tool.name, tool.execute.bind(tool)]));
  const descriptors = tools.map(({ name, description, inputSchema }) => ({
    name,
    description,
    inputSchema,
  }));
  const params = { ...config, tools: descriptors };
  const snapshot = config.timeoutMs === undefined ? structuredClone(params) : params;
  const timeoutMs =
    config.timeoutMs ?? (await peer.call("workers/describe", { worker: config.worker })).limits.timeoutMs;
  const { sessionId } = await peer.call("session/new", snapshot);
  let closing: Promise<void> | undefined;
  let disposed = false;

  async function cancel() {
    const turn = active.get(sessionId);
    if (!turn) return;
    turn.controller.abort();
    await peer.call("session/cancel", { sessionId, turnId: turn.turnId });
  }
  function close() {
    if (closing) return closing;
    disposed = true;
    active.get(sessionId)?.controller.abort();
    if (peer.signal.aborted) return Promise.resolve();
    // A locally rejected send leaves the remote session open. Allow cleanup to be retried.
    closing = peer.call("session/close", { sessionId }).then(
      () => undefined,
      (error: unknown) => {
        closing = undefined;
        throw error;
      },
    );
    return closing;
  }

  return {
    id: sessionId,
    async prompt(input) {
      if (disposed) throw closed();
      return runPrompt({ peer, active, sessionId, tools: byName, timeoutMs, cancel, close }, input);
    },
    cancel,
    close,
  };
}
