import type { JsonObject, Tool } from "@quasit/client";

import { ItemError } from "../nodes/Quasit/item-error.js";

import { checkBindings, type CallbackContext } from "./bindings.js";
import { discoverTools } from "./discover.js";
import { json, object } from "./json.js";

// Bind once, preserving the receiver. A rejected invocation must never fall through
// to a second method on the same tool. LangChain's func takes config after runManager.
function bind(source: Record<string, unknown>, name: string) {
  for (const key of ["invoke", "call", "func"]) {
    const method = source[key];
    if (typeof method !== "function") continue;
    const invoke = method as (...args: unknown[]) => unknown;
    return (args: JsonObject, signal: AbortSignal) => {
      const config = { signal };
      return key === "func" ? invoke.call(source, args, undefined, config) : invoke.call(source, args, config);
    };
  }
  throw new ItemError(`Connected tool "${name}" has no supported callback.`);
}

/** Each run owns its callbacks. The SDK invalidates the turn signal on every exit. */
export async function connectedTools(
  context: CallbackContext,
  index: number,
  cancellation?: AbortSignal,
  onInvoke?: () => void,
): Promise<Tool[]> {
  checkBindings(context);
  const connections = await discoverTools(context, index, cancellation);
  return connections.map(({ descriptor, source, accepts }) => {
    const invoke = bind(source, descriptor.name);
    return {
      ...descriptor,
      async execute(args, { signal }) {
        try {
          signal.throwIfAborted();
          // LangChain interprets this discriminator as a nested call and unwraps args.
          if (args.type === "tool_call" || !accepts(args)) throw new Error("Invalid arguments.");
          signal.throwIfAborted();
          onInvoke?.();
          const result = await invoke(args, signal);
          signal.throwIfAborted();
          if (object(result)) {
            // A lookup can return a domain record whose own status is "error".
            const message = result.type === "tool" && typeof result.tool_call_id === "string";
            if (result.isError === true || (message && result.status === "error")) throw new Error("Tool error.");
          }
          return json(result);
        } catch {
          throw new Error("Connected tool failed. Its outcome may be unknown.");
        }
      },
    };
  });
}
