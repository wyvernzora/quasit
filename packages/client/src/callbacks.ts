import {
  codes,
  QuasitError,
  type Json,
  type JsonObject,
  type ToolDescriptor,
  type Update,
  type Handlers,
  type Peer,
} from "@quasit/protocol";

/**
 * A client-side action advertised to the model. Supply a trusted object-root JSON
 * Schema as inputSchema. The worker validates the model's untrusted arguments against it.
 */
export interface Tool extends ToolDescriptor {
  /**
   * Authorize the requested action and return a JSON value for the model.
   * Use context.callId to correlate the invocation and context.signal to stop pending work.
   * The signal also fires when the turn ends, even after a successful callback.
   */
  execute: (args: JsonObject, context: { signal: AbortSignal; callId: string }) => Json | Promise<Json>;
}

export type Executors = Map<string, Tool["execute"]>;

interface Active {
  turnId: string;
  controller: AbortController;
  seen: Set<string>;
  tools: Executors;
  onUpdate: (event: Update) => void;
}
export const closed = () => new QuasitError(codes.closed, "Unknown or closed session");
export type ActiveTurns = Map<string, Active>;

/**
 * Route incoming requests only to the active turn that owns the tool.
 * A call ID may execute once per turn. Cancellation frees the RPC slot even if
 * the implementation continues running after its signal fires.
 */
export function callbacks(active: ActiveTurns): { handlers: Handlers; update: Peer["update"]; abortAll: () => void } {
  const handlers: Handlers = {
    async "tools/call"({ sessionId, turnId, callId, name, arguments: args }) {
      const turn = active.get(sessionId);
      const execute = turn?.tools.get(name);
      if (turn?.turnId !== turnId || !execute || turn.seen.has(callId) || turn.controller.signal.aborted)
        throw closed();
      turn.seen.add(callId);
      // Release the inbound RPC slot even if a cancelled client tool ignores its signal.
      const { signal } = turn.controller;
      const interrupted = Promise.withResolvers<never>();
      const abort = () => {
        interrupted.reject(closed());
      };
      signal.addEventListener("abort", abort, { once: true });
      try {
        const output = await Promise.race([
          interrupted.promise,
          Promise.resolve().then(() => {
            signal.throwIfAborted();
            return execute(args, { signal, callId });
          }),
        ]);
        signal.throwIfAborted();
        return { output };
      } catch {
        throw new QuasitError(codes.tool, "Client tool failed");
      } finally {
        signal.removeEventListener("abort", abort);
      }
    },
  };
  const update: Peer["update"] = ({ sessionId, turnId, event }) => {
    const turn = active.get(sessionId);
    if (turn?.turnId === turnId && !turn.controller.signal.aborted) turn.onUpdate(event);
  };

  function abortAll() {
    for (const turn of active.values()) turn.controller.abort();
    active.clear();
  }
  return { handlers, update, abortAll };
}
