import { codes, QuasitError, type Json } from "@quasit/core";

import type { SandboxTool } from "./options.js";
import { SandboxError } from "./error.js";
import type { Reply, Request } from "./messages.js";
import { serialize } from "./prepare.js";

/** An engine failure keeps its code. Any other host error is a failed tool. */
function replyCode(error: unknown): string {
  try {
    if (error instanceof QuasitError) {
      // Read once: a getter could answer a valid code to the check and other text to the guest.
      const code = error.code;
      if (Object.values(codes).includes(code)) {
        return code;
      }
    }
  } catch {
    // A host may throw an arbitrary value, including a proxy.
  }
  return codes.tool;
}

/** Each failed call's own error stays in `failures`, so the task can fail with it if it does not catch it. */
export async function dispatch(
  request: Request,
  tools: SandboxTool[],
  signal: AbortSignal,
  failures: Map<number, unknown>,
): Promise<Reply> {
  const { id, slot, input } = request;
  const tool = tools[slot];
  const args = JSON.parse(input) as Json;
  if (!tool || !args || typeof args !== "object" || Array.isArray(args)) {
    throw new SandboxError("bridge");
  }
  let result: Json;
  try {
    result = await tool(args, signal);
  } catch (error) {
    // Host errors can contain secrets. Only a generic rejection with the code goes back.
    failures.set(id, error);
    return { id, code: replyCode(error) };
  }
  if (signal.aborted) {
    return { id };
  }
  return { id, output: serialize(result) };
}
