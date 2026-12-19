import type { Peer, SessionOptions, Result } from "@quasit/protocol";

import { runPrompt, type Prompt } from "./prompt.js";
import { closed, type Tool, type ActiveTurns } from "./callbacks.js";

/**
 * Select a worker and model from discovery and supply the tools available to this session.
 * Requested limits apply to each prompt and can only lower the worker’s ceilings.
 * Metadata is for correlation and grants no access to tools or workers.
 */
export type SessionConfig = Omit<SessionOptions, "tools"> & { tools?: readonly Tool[] };

/** A conversation bound to the connection that created it. Successful prompts share context. */
export interface Session {
  /** Opaque identifier scoped to this connection. */
  readonly id: string;
  /**
   * Run a single turn. Overlapping prompts on this session fail with codes.busy.
   * Token counts in result.usage cover only this prompt. A failed or cancelled worker turn ends the session.
   */
  prompt(input: Prompt): Promise<Result>;
  /** Signal the active turn to stop. Await the prompt promise for its final outcome. */
  cancel(): Promise<void>;
  /**
   * Prevent further prompts and ask the worker to release the conversation.
   * Concurrent calls share one request. A failed close can be retried.
   */
  close(): Promise<void>;
}

export async function openSession(
  peer: Peer,
  active: ActiveTurns,
  { tools = [], ...config }: SessionConfig,
  includeUsage: boolean,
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
      return runPrompt({ peer, active, sessionId, tools: byName, timeoutMs, cancel, close, includeUsage }, input);
    },
    cancel,
    close,
  };
}
