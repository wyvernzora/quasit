import type { HandedRequest, HandOff } from "./handoff.js";

/**
 * Asked once for each request, when its connection is ready and before its first byte. The request waits for the answer
 * with its connection, and is sent only if this resolves and `HandOff` then lets it go. It is given the object that
 * `HandOff` is given for the same request, and that no other request is, so a host can tell which belong together. A
 * request that ends while it waits is not handed over, whatever this answers later. It runs in the asynchronous context
 * in which the driver was asked to send.
 */
export type Check = (request: HandedRequest, signal: AbortSignal) => Promise<void>;

/** What a host is told of each request, by the object that `Check` and `HandOff` were given for it. */
export interface Outcome {
  /**
   * A whole answer has come, whatever it says, to a message that expects a result. No other message has one. If the
   * driver fails such a request that was handed over and has not told this of it, nobody knows whether the server acted
   * on it. It comes before the driver says how the request ended.
   */
  readonly answered: (request: HandedRequest) => void;
  /** The request has no connection any more, and can get none. That can be long after the driver has given it up. */
  readonly ended: (request: HandedRequest) => void;
}

/** What one request goes through before its first byte, and what is told of it after that. */
export interface RequestGuard {
  readonly check?: ((signal: AbortSignal) => Promise<void>) | undefined;
  readonly handOff?: (() => undefined) | undefined;
  readonly answered?: (() => void) | undefined;
  readonly ended?: (() => void) | undefined;
}

export interface HostCallbacks {
  readonly handOff?: HandOff | undefined;
  readonly check?: Check | undefined;
  readonly outcome?: Outcome | undefined;
}

/** Makes the guard of each request of a connection. Call it once for each, since the host tells them apart by it. */
export type GuardRequest = (method: string) => RequestGuard;

/** Undefined for a host that guards nothing. */
export function guarding(connection: string, { handOff, check, outcome }: HostCallbacks): GuardRequest | undefined {
  if (!handOff && !check && !outcome) {
    return undefined;
  }
  return method => {
    const request: HandedRequest = Object.freeze({ connection, method });
    return {
      check: check && (signal => check(request, signal)),
      handOff:
        handOff &&
        (() => {
          handOff(request);
        }),
      answered:
        outcome &&
        (() => {
          outcome.answered(request);
        }),
      ended:
        outcome &&
        (() => {
          outcome.ended(request);
        }),
    };
  };
}
