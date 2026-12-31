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
  /** A lease that the run counts on is no longer its own, so nothing was changed under it. */
  lease_lost: "lease_lost",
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
