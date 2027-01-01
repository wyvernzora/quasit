import { AsyncLocalStorage } from "node:async_hooks";

import type { Check, HandedRequest, HandOff } from "@quasit/connections";

/** Checks that one request may be sent, and answers what to call right before it is, which throws if it no longer may. */
export type Authorize = (signal: AbortSignal) => Promise<() => void>;

/** What a driver may send while it does one thing for a run. */
export interface Scope {
  /** The one connection that it may send on. */
  readonly connection: string;
  /** Asked for each message that makes a session or lists tools. */
  readonly setUp: Authorize;
  /** Asked for the request of the call itself. Without it there is none. */
  readonly call?: Authorize;
}

interface Opened extends Scope {
  isOver: boolean;
}

const scopes = new AsyncLocalStorage<Opened>();

/** What a driver asks before each request, and right before it is sent. */
export interface Guard {
  readonly check: Check;
  readonly handOff: HandOff;
}

/** No call of a run that goes on asked for the request. */
export class UnauthorizedRequestError extends Error {
  override name = "UnauthorizedRequestError";
}

/** Let a driver send what the scope allows for as long as `work` takes, and nothing that it began for that later. */
export async function within<T>(scope: Scope, work: () => Promise<T>): Promise<T> {
  const opened: Opened = { ...scope, isOver: false };
  try {
    return await scopes.run(opened, work);
  } finally {
    opened.isOver = true;
  }
}

/**
 * What a driver asks for each request, by what it says that the request is for. A request is sent only if the scope in
 * which the driver was asked for it authorizes this one: neither another request nor another scope can use that.
 */
export function guardOf(purposeOf: (method: string) => "setUp" | "call" | undefined): Guard {
  const authorized = new WeakMap<HandedRequest, () => void>();
  return {
    check: async (request, signal) => {
      const scope = scopes.getStore();
      const purpose = purposeOf(request.method);
      const authorize = purpose && scope?.[purpose];
      if (!authorize || scope.connection !== request.connection) {
        throw new UnauthorizedRequestError("No call asked for the request");
      }
      refuseOutside(scope);
      const start = await authorize(signal);
      authorized.set(request, () => {
        refuseOutside(scope);
        start();
      });
    },
    handOff: request => {
      const start = authorized.get(request);
      if (!authorized.delete(request) || !start) {
        throw new UnauthorizedRequestError("The request was not checked");
      }
      start();
    },
  };
}

function refuseOutside({ isOver }: Opened) {
  if (isOver) {
    throw new UnauthorizedRequestError("The call that asked for the request has ended");
  }
}
