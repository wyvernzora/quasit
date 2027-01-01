import { AsyncLocalStorage } from "node:async_hooks";

import type { Check, HandedRequest, HandOff, Outcome } from "@quasit/connections";

import { oneAtATime, type Queue } from "../../../server/one-at-a-time.js";
import { unlessAborted } from "../../cancellation/gate.js";
import { CancellationRequestedError } from "../../cancellation/requested.js";
import { OwnerLostError } from "../../changes/owner.js";
import { LostAnswerError } from "../../interruption/lost-answer.js";

/** Checks that one request may be sent, and answers what to call right before it is, which throws if it no longer may. */
export type Authorize = (signal: AbortSignal) => Promise<() => void>;

/** What a driver may send while it does one thing for a run: a call, or the listing of a source. */
export interface Scope {
  /** The one connection that it may send on. */
  readonly connection: string;
  /** Aborts when nobody waits any more for what the driver does. */
  readonly signal: AbortSignal;
  /** Asked for each message that makes a session, lists tools or answers the server. */
  readonly setUp: Authorize;
  /** Asked for the request of the call itself. Without it there is none. */
  readonly call?: Authorize;
  /** Throws once the time of whoever calls is over, also before `signal` tells. */
  readonly refuseStopped?: () => void;
}

interface Opened extends Scope {
  /** Only the first reason counts, and none once `signal` has aborted. */
  readonly end: (reason: unknown) => void;
  /** One after another, or a server that asks much at once would take every session of the database. */
  readonly checks: Queue;
  /** Each of those that may still have a connection, until it has none. */
  readonly requests: Set<Promise<undefined>>;
  callState?: "sent" | "answered";
}

const scopes = new AsyncLocalStorage<Opened>();

/** One connection that the scope of a run and its own driver know by different names. */
interface Naming {
  readonly inRun: string;
  readonly inDriver: string;
}

const namings = new AsyncLocalStorage<Naming>();

/** Do what sends over a connection of this naming. In a scope of any other connection it may send nothing more by that. */
export const sendingAs = <T>(naming: Naming, work: () => T): T => namings.run(naming, work);

/** What its driver calls the one connection of the scope. */
function driversName({ connection }: Scope) {
  const naming = namings.getStore();
  return naming?.inRun === connection ? naming.inDriver : connection;
}

/** What a driver asks before each request and right before it is sent, and what it tells of it then. */
export interface Guard {
  readonly check: Check;
  readonly handOff: HandOff;
  readonly outcome: Outcome;
}

/** No call of a run that goes on asked for the request. */
export class UnauthorizedRequestError extends Error {
  override name = "UnauthorizedRequestError";
}

/** What goes on over a held connection. */
export interface Carrying<T> {
  readonly result: Promise<T>;
  /** Settles once nothing of it uses the connection any more, which can be long after the result. */
  readonly settled: Promise<unknown>;
}

/**
 * Let a driver send what the scope allows until the result is there, and nothing that it began for that later. The first
 * refusal of a request is the result at once, whatever the driver makes of it. The signal tells the driver of every
 * end, and the checks that are still under way end by it too.
 *
 * If the request of the call was sent and the work ends without its answer, the result is a `LostAnswerError`, unless
 * nobody waits for the call any more, its time is over or the run has another owner.
 */
export function within<T>(scope: Scope, work: (signal: AbortSignal) => Promise<T>): Carrying<T> {
  const ending = new AbortController();
  const signal = AbortSignal.any([scope.signal, ending.signal]);
  const end = (reason: unknown) => {
    ending.abort(reason);
  };
  const opened: Opened = { ...scope, signal, end, checks: oneAtATime(), requests: new Set() };
  const worked = scopes.run(opened, async () => work(signal));
  const result = unlessAborted(signal, worked)
    .catch((error: unknown) => {
      if (scope.signal.aborted || !isAnswerLost(opened, error)) {
        throw error;
      }
      scope.refuseStopped?.();
      throw new LostAnswerError("The answer to a call was lost");
    })
    .finally(() => {
      end(new UnauthorizedRequestError("The call that asked for the request has ended"));
    });
  return { result, settled: allEnded(worked, opened) };
}

const isAnswerLost = ({ callState }: Opened, error: unknown) =>
  callState === "sent" && !(error instanceof OwnerLostError);

/** A driver can be done with a request long before the connection of that is closed. */
async function allEnded(worked: Promise<unknown>, { requests }: Opened) {
  await Promise.allSettled([worked]);
  while (requests.size > 0) {
    await Promise.all(requests);
  }
}

/** What is known of a request that a scope was asked for. */
interface Known {
  readonly scope: Opened;
  readonly isCall: boolean;
  /** Called once the request has no connection any more. */
  readonly end: () => void;
  /** Called right before the request is sent, and only once. */
  start?: (() => void) | undefined;
}

/**
 * What a driver asks for each request, by what it says that the request is for. A request is sent only if the scope in
 * which the driver was asked for it authorizes this one: neither another request nor another scope can use that.
 */
export function guardOf(purposeOf: (method: string) => "setUp" | "call" | undefined): Guard {
  const known = new WeakMap<HandedRequest, Known>();
  return {
    check: async (request, signal) => {
      const scope = scopes.getStore();
      const purpose = purposeOf(request.method);
      const authorize = purpose && scope?.[purpose];
      if (!authorize || driversName(scope) !== request.connection) {
        throw new UnauthorizedRequestError("No call asked for the request");
      }
      const asked: Known = { scope, isCall: purpose === "call", end: countRequest(scope) };
      known.set(request, asked);
      asked.start = await checked(scope, authorize, signal);
    },
    handOff: request => {
      const asked = known.get(request);
      if (!asked?.start) {
        throw new UnauthorizedRequestError("The request was not checked");
      }
      const { scope, isCall, start } = asked;
      asked.start = undefined;
      begin(scope, start);
      if (isCall) {
        scope.callState = "sent";
      }
    },
    outcome: {
      answered: request => {
        const asked = known.get(request);
        if (asked?.isCall) {
          asked.scope.callState = "answered";
        }
      },
      ended: request => known.get(request)?.end(),
    },
  };
}

function countRequest({ requests }: Opened) {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  requests.add(promise);
  return () => {
    requests.delete(promise);
    resolve(undefined);
  };
}

/** A request that ends while it is checked is not refused, and what asked for it goes on. */
async function checked(scope: Opened, authorize: Authorize, signal: AbortSignal) {
  const ended = AbortSignal.any([scope.signal, signal]);
  try {
    return await scope.checks.run(async () => {
      ended.throwIfAborted();
      return authorize(ended);
    });
  } catch (error) {
    if (!signal.aborted) {
      refuse(scope, error);
    }
    throw error;
  }
}

function begin(scope: Opened, start: () => void) {
  scope.signal.throwIfAborted();
  try {
    start();
  } catch (error) {
    refuse(scope, error);
    throw error;
  }
}

/** A call that was sent goes on when its run is only asked to be cancelled, until it is decided what comes of that. */
function refuse({ callState, end }: Opened, error: unknown) {
  if (!(callState && error instanceof CancellationRequestedError)) {
    end(error);
  }
}
