/** Stable failure categories for hosts that need to select a recovery action. */
export const codes = {
  invalid: "invalid",
  internal: "internal",
  unavailable: "unavailable",
  busy: "busy",
  closed: "closed",
  cancelled: "cancelled",
  timeout: "timeout",
  limit: "limit",
  structured: "structured",
  provider: "provider",
  tool: "tool",
} as const;

export class QuasitError extends Error {
  override name = "QuasitError";

  constructor(
    readonly code: (typeof codes)[keyof typeof codes],
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}
