import type { Json } from "@quasit/core";

import type { SandboxTool } from "./contract.js";
import { SandboxError } from "./error.js";
import type { Reply, Request } from "./messages.js";
import { serialize } from "./prepare.js";

export async function dispatch(request: Request, tools: SandboxTool[], signal: AbortSignal): Promise<Reply> {
  const { id, slot, input } = request;
  const tool = tools[slot];
  const args = JSON.parse(input) as Json;
  if (!tool || !args || typeof args !== "object" || Array.isArray(args)) throw new SandboxError("bridge");
  let result: Json;
  try {
    result = await tool(args, signal);
  } catch {
    // Host errors can contain secrets. Only a generic rejection goes back.
    return { id };
  }
  if (signal.aborted) return { id };
  return { id, output: serialize(result) };
}
