import { type Handoff, handOff, type HeldCall, StaleHoldError } from "./handoff.js";
import { type Hold, holdWhenReady, refuseSuperseded, type Sending } from "./hold.js";
import { onStop } from "./stop-check.js";

/** What goes on over a held connection. */
export interface Carrying<T> {
  readonly result: Promise<T>;
  /** Settles once nothing of it uses the connection any more, which can be long after the result. */
  readonly settled: Promise<unknown>;
}

export interface Sent<T> {
  readonly result: Promise<T>;
  /** Settles once the call holds no connection and takes none again. It never rejects. */
  readonly released: Promise<unknown>;
}

/**
 * Carry a call out over the connection of its run, beginning one request at most. A run whose connection is replaced
 * before its request began waits for the new one and goes through everything again. A request that has begun ends on the
 * connection it began on, and is never sent again, whatever becomes of it: whether it arrived is not known here.
 *
 * A call holds one connection at a time, and lets go of it only once `carryOut` has settled, however late.
 */
export function sendOnce<T>(sending: Sending, carryOut: Work<T>["carryOut"]): Sent<T> {
  const answer = Promise.withResolvers<T>();
  const released = carryOutUntilCurrent(sending, { carryOut, answer }).catch(answer.reject);
  return { result: answer.promise, released };
}

interface Work<T> {
  readonly carryOut: (call: HeldCall) => Carrying<T>;
  readonly answer: Pick<PromiseWithResolvers<T>, "resolve" | "reject">;
}

async function carryOutUntilCurrent<T>(sending: Sending, work: Work<T>) {
  while (!(await carryOutOnce(sending, work))) {
    refuseSuperseded(sending.owner);
  }
}

async function carryOutOnce<T>(sending: Sending, work: Work<T>) {
  const hold = await holdWhenReady(sending);
  try {
    const { ended, isOver } = await carryOutOn(hold, handOff(sending, hold), work);
    // Nobody who stopped the call waits for an old connection that is slow to end.
    const callOff = isOver ? undefined : onStop(sending.stops, work.answer.reject);
    await ended;
    callOff?.();
    return isOver;
  } finally {
    hold.release();
  }
}

/**
 * Whether the call has its answer, and when nothing uses the connection any more. It has no answer if the connection was
 * replaced before the request began.
 */
async function carryOutOn<T>(hold: Hold, handoff: Handoff, { carryOut, answer }: Work<T>) {
  // What `carryOut` throws is a result that rejected, with nothing left to settle.
  const carrying = new Promise<Carrying<T>>(resolve => {
    resolve(carryOut(handoff.call));
  });
  const result = carrying.then(({ result }) => result);
  // Listened to from the start, since it can reject before the result is there.
  const ended = Promise.allSettled([carrying.then(({ settled }) => settled)]);
  await Promise.allSettled([result]);
  const refusal = handoff.refusal();
  const isOver = !isOutdated(hold, handoff);
  if (isOver && refusal) {
    answer.reject(refusal.error);
  } else if (isOver) {
    answer.resolve(result);
  }
  return { ended, isOver };
}

/** Whether nothing was sent and that may only be so because the connection was replaced. */
function isOutdated(hold: Hold, handoff: Handoff) {
  if (handoff.isStarted()) {
    return false;
  }
  const refusal = handoff.refusal();
  if (refusal) {
    return refusal.error instanceof StaleHoldError;
  }
  // It failed by itself, as a list can on a connection that is being replaced. The hold is used up before anything else
  // is looked at, so that nothing begins on it any more, also if the connection comes back.
  return !hold.start(() => true) || !hold.isCurrent();
}
