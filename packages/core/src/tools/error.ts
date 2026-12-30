import { codes, QuasitError } from "../errors.js";

/** The most UTF-16 units that the text of a `ToolError` has. */
export const maxToolErrorText = 1024;

/**
 * Thrown by a host tool that answered, and whose answer is an error its caller can act on. The text reaches only the
 * direct caller of the tool and the trace, so it must hold nothing the tool would not put in an output.
 */
export class ToolError extends Error {
  override name = "ToolError";

  constructor(text: string) {
    super(text.slice(0, maxToolErrorText));
  }
}

/**
 * The capped text of a `ToolError`, read once. Only an instance of this package's `ToolError` has one: an error of a
 * different class, or one that merely has the same name, has none.
 */
export function toolErrorText(value: unknown) {
  try {
    if (!(value instanceof ToolError)) {
      return undefined;
    }
    const text: unknown = value.message;
    return typeof text === "string" ? text.slice(0, maxToolErrorText) : undefined;
  } catch {
    // A plugin may throw an arbitrary value, including a proxy.
    return undefined;
  }
}

/** The text a failed tool call reported, for its direct caller. A failed task never carries one. */
export function reportedError(error: unknown) {
  try {
    return toolErrorText(error instanceof QuasitError && error.code === codes.tool ? error.cause : error);
  } catch {
    return undefined;
  }
}
