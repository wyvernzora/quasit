import { codes, QuasitError, reportedError, ToolError } from "@quasit/core";

/**
 * The error Pi turns into the model's result for a failed call: the text its tool reported, or else one line with the
 * engine's failure code. Nothing else from the failure reaches the model, so a failed child task gives only its code.
 * A direct callback reports text only by throwing a `ToolError` itself, never one wrapped in another error.
 */
export function failedCall(error: unknown, engine: boolean) {
  const text = engine || error instanceof ToolError ? reportedError(error) : undefined;
  if (text) {
    return new Error(text);
  }
  const code = engine && error instanceof QuasitError ? error.code : codes.tool;
  return new Error(`Tool failed (${code}). Its outcome may be unknown.`);
}
