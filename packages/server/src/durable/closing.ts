/** Whether all work had stopped when the close went on without it, or how much had not. */
export type CloseResult = { readonly status: "stopped" } | { readonly status: "abandoned"; readonly count: number };

/** What has begun and can still act, each until it is ended. */
export function workUnderWay() {
  const active = new Set<symbol>();
  const { promise: stopped, resolve } = Promise.withResolvers<undefined>();
  let isLast = false;
  const settle = () => {
    if (isLast && active.size === 0) {
      resolve(undefined);
    }
  };
  return {
    /** Counts one until the function returned is called, however often it is. */
    begin: () => {
      const work = Symbol("work");
      active.add(work);
      return () => {
        active.delete(work);
        settle();
      };
    },
    count: () => active.size,
    /** Resolves once nothing is under way. Nothing may begin after the first call. */
    stopped: () => {
      isLast = true;
      settle();
      return stopped;
    },
  };
}

/** What a close waits for, beside its work. */
export interface Waiting {
  /** Resolves once the work that still goes on was cut off, a moment before `end`. */
  readonly cutoff: Promise<void>;
  /** Resolves once the work is waited for no longer. */
  readonly end: Promise<void>;
}

interface Ending extends Pick<Waiting, "end"> {
  readonly underWay: ReturnType<typeof workUnderWay>;
  readonly tearDown: () => Promise<void>;
  /** Called once the process may open durable runs again: all is torn down and nothing is under way. */
  readonly release: () => void;
}

/** Wait for the work to stop, or for the end of the wait, and tear down what it runs on. */
export async function endWork({ underWay, end, tearDown, release }: Ending): Promise<CloseResult> {
  const stopped = underWay.stopped();
  await Promise.race([stopped, end]);
  const count = underWay.count();
  await tearDown();
  // What goes on after that still acts on the process's one library.
  void stopped.then(release);
  return count === 0 ? { status: "stopped" } : { status: "abandoned", count };
}

/**
 * Do `close` once, however often it is asked for, and refuse the rest from when it begins. `cutOff` is called at the
 * cutoff, in the same turn: for a grace of 0 what the caller goes on with finds the work cut off.
 */
export function closeOnce(close: (waiting: Waiting) => Promise<CloseResult>, cutOff: () => void = () => undefined) {
  let closing: Promise<CloseResult> | undefined;
  const cutoff = earliestInstant(cutOff);
  const end = earliestInstant();
  const callOff = () => {
    cutoff.callOff();
    end.callOff();
  };
  return {
    // The library is the process's, so a later launch would answer for this one.
    refuseClosed: () => {
      if (closing) {
        throw new Error("The durable runs are closed");
      }
    },
    close: (graceMs: number) => {
      const calledAt = monotonicNow();
      if (!closing) {
        const { promise, resolve } = Promise.withResolvers<CloseResult>();
        // First, since what hears of the close can ask for it again.
        closing = promise;
        resolve(close({ cutoff: cutoff.reached, end: end.reached }).finally(callOff));
      }
      const waitMs = timedGraceMs(graceMs);
      cutoff.allow(calledAt + waitMs - Math.min(endingMs, waitMs / 2));
      end.allow(calledAt + waitMs);
      return closing;
    },
  };
}

/**
 * How much of a grace is left to what is cut off, to close its sockets and to hear of a commit that was sent. It is half
 * of a grace that is less than twice as long.
 */
const endingMs = 2_000;

/** The longest wait of a timer, which fires at once if given more. */
const longestGraceMs = 2 ** 31 - 1;

/** What is out of a timer's range, NaN included, is brought into it. */
const timedGraceMs = (graceMs: number) => Math.min(Math.max(graceMs || 0, 0), longestGraceMs);

/** Not the system clock, which can be set while a close waits. */
const monotonicNow = () => performance.now();

/** The earliest of the instants given, at which `onReached` is called. */
function earliestInstant(onReached: () => void = () => undefined) {
  const { promise: reached, resolve } = Promise.withResolvers<undefined>();
  let at = Infinity;
  let timer: NodeJS.Timeout | undefined;
  const callOff = () => {
    clearTimeout(timer);
    at = -Infinity;
  };
  const reach = () => {
    onReached();
    resolve(undefined);
  };
  const allow = (instant: number) => {
    if (instant >= at) {
      return;
    }
    clearTimeout(timer);
    at = instant;
    const waitMs = instant - monotonicNow();
    if (waitMs <= 0) {
      reach();
    } else {
      timer = setTimeout(reach, waitMs);
    }
  };
  return { reached, allow, callOff };
}
