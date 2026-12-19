/** JSON-RPC and Quasit error codes shared by callers and workers. */
export const codes = {
  invalid: -32602,
  method: -32601,
  internal: -32603,
  unauthorized: -32001,
  version: -32002,
  unavailable: -32003,
  busy: -32004,
  closed: -32005,
  cancelled: -32006,
  timeout: -32007,
  limit: -32008,
  structured: -32009,
  provider: -32010,
  tool: -32011,
  disconnected: -32012,
} as const;

/**
 * A protocol or execution failure. Use the numeric code to select recovery behavior.
 * A timeout or disconnect can leave the outcome of a tool invocation unknown.
 */
export class QuasitError extends Error {
  override name = "QuasitError";

  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

export const disconnected = () =>
  new QuasitError(codes.disconnected, "Connection lost. Pending actions may have completed.");
