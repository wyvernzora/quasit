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

export interface Tool extends ToolDescriptor {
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
