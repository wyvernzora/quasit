/** What a driver is about to send. It names no URL, header or body, any of which could hold a secret. */
export interface HandedRequest {
  /** The connection's name. */
  readonly connection: string;
  /** What the driver sends by: an HTTP method, or the method of a protocol that the driver speaks over HTTP. */
  readonly method: string;
}

/**
 * Called once for each request, when its connection is ready and before its first byte. The request is sent as soon as
 * this returns, unless it throws or aborts the signal of the call. It answers nothing, so an `async` function, whose
 * refusal would come too late, is not one. It runs in the asynchronous context in which the driver was asked to send.
 */
export type HandOff = (request: HandedRequest) => undefined;
