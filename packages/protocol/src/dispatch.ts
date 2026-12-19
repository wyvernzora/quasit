import { createJSONRPCSuccessResponse, createJSONRPCErrorResponse } from "json-rpc-2.0";

import { codes, QuasitError } from "./errors.js";
import { requests, type Handlers, type Method } from "./contract.js";
import { maxPending } from "./limits.js";

export function createDispatcher(
  handlers: Handlers,
  write: (message: unknown) => void,
  close: () => void,
  end: () => void,
) {
  const incoming = new Set<string | number>();

  async function handle(key: string | number, method: string, params: unknown) {
    try {
      if (!Object.hasOwn(requests, method) || !Object.hasOwn(handlers, method)) {
        throw new QuasitError(codes.method, "Unknown method");
      }
      const name = method as Method;
      const parsed = requests[name].safeParse(params);
      if (!parsed.success) throw new QuasitError(codes.invalid, "Invalid request parameters");
      // The method selects both the parser and the matching handler.
      const { data } = parsed;
      const handler = handlers[name] as (args: typeof data) => unknown;
      const value = await handler(data);
      write(createJSONRPCSuccessResponse(key, value));
    } catch (error) {
      const fault = error instanceof QuasitError ? error : new QuasitError(codes.internal, "Request failed");
      write(createJSONRPCErrorResponse(key, fault.code, fault.message));
      // Stop this read loop immediately, including any pipelined retries.
      if (method === "initialize") end();
    } finally {
      incoming.delete(key);
    }
  }

  return function dispatch(id: string | number, method: string, params: unknown) {
    if (incoming.size >= maxPending || incoming.has(id)) {
      close();
      return;
    }
    incoming.add(id);
    void handle(id, method, params).catch(close);
  };
}
