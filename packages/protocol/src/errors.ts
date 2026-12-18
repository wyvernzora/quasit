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
