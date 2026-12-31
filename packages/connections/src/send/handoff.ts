import { AsyncResource } from "node:async_hooks";

import type { Dispatcher } from "undici";

/** What a driver is about to send. It names no URL, header or body, any of which could hold a secret. */
export interface HandedRequest {
  /** The connection's name. */
  readonly connection: string;
  /** What the driver sends by: an HTTP method, or the method of a protocol that the driver speaks over HTTP. */
  readonly method: string;
}

/**
 * Called once for each request, when its connection is ready and before its first byte. The request is sent as soon as
 * this returns, and only a throw in here is sure to keep it from being sent. It answers nothing, so an `async`
 * function, whose refusal would come too late, is not one. It runs in the asynchronous context in which the driver was
 * asked to send, which for a cancellation is that of whoever cancelled.
 */
export type HandOff = (request: HandedRequest) => undefined;

/** Run `handOff` right before the request is written, in the asynchronous context in which this is called. */
export function handingOff(handOff: () => undefined): Dispatcher.DispatcherComposeInterceptor {
  const inCallersContext = AsyncResource.bind(handOff);
  return dispatch => (options, handler) => {
    const start = handler.onRequestStart?.bind(handler);
    handler.onRequestStart = (controller, context) => {
      start?.(controller, context);
      if (!controller.aborted) {
        inCallersContext();
      }
    };
    return dispatch(options, handler);
  };
}
