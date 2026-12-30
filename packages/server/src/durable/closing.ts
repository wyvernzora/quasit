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

interface Ending {
  readonly underWay: ReturnType<typeof workUnderWay>;
  /** Resolves once the work is waited for no longer. */
  readonly cutoff: Promise<void>;
  readonly tearDown: () => Promise<void>;
  /** Called once the process may open durable runs again: all is torn down and nothing is under way. */
  readonly release: () => void;
}

/** Wait for the work to stop, or for the cutoff, and tear down what it runs on. */
export async function endWork({ underWay, cutoff, tearDown, release }: Ending): Promise<CloseResult> {
  const stopped = underWay.stopped();
  await Promise.race([stopped, cutoff]);
  const count = underWay.count();
  await tearDown();
  // What goes on after the cutoff still acts on the process's one library.
  void stopped.then(release);
  return count === 0 ? { status: "stopped" } : { status: "abandoned", count };
}

/** Do `close` once, however often it is asked for, and refuse the rest from when it begins. */
export function closeOnce(close: (cutoff: Promise<void>) => Promise<CloseResult>) {
  let closing: Promise<CloseResult> | undefined;
  const cutoff = earliestCutoff();
  return {
    // The library is the process's, so a later launch would answer for this one.
    refuseClosed: () => {
      if (closing) {
        throw new Error("The durable runs are closed");
      }
    },
    close: (graceMs: number) => {
      cutoff.allow(graceMs);
      if (!closing) {
        const { promise, resolve } = Promise.withResolvers<CloseResult>();
        // First, since what hears of the close can ask for it again.
        closing = promise;
        resolve(close(cutoff.reached).finally(cutoff.callOff));
      }
      return closing;
    },
  };
}

/** The longest wait of a timer, which fires at once if given more. */
const longestGraceMs = 2 ** 31 - 1;

/** What is out of a timer's range, NaN included, is brought into it. */
const timedGraceMs = (graceMs: number) => Math.min(Math.max(graceMs || 0, 0), longestGraceMs);

/** The end of the shortest of the graces given, each counted from when it was. */
function earliestCutoff() {
  const { promise: reached, resolve } = Promise.withResolvers<undefined>();
  let at = Infinity;
  let timer: NodeJS.Timeout | undefined;
  const callOff = () => {
    clearTimeout(timer);
    at = -Infinity;
  };
  const allow = (graceMs: number) => {
    const waitMs = timedGraceMs(graceMs);
    // Not the system clock, which can be set meanwhile.
    const end = performance.now() + waitMs;
    if (end >= at) {
      return;
    }
    clearTimeout(timer);
    at = end;
    if (waitMs === 0) {
      resolve(undefined);
    } else {
      timer = setTimeout(resolve, waitMs, undefined);
    }
  };
  return { reached, allow, callOff };
}
