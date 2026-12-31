import { addAbortListener } from "node:events";

import { codes, QuasitError } from "../errors.js";

class Stop extends QuasitError {}

/** Only engine failures cross this boundary. Host-supplied abort reasons can be private. */
function failure(signal: AbortSignal) {
  return signal.reason instanceof Stop ? signal.reason : new Stop(codes.cancelled, "Invocation cancelled");
}

/** Only goes forward. What its milliseconds are counted from does not matter. */
export interface Clock {
  readonly now: () => number;
}

const processClock: Clock = { now: () => performance.now() };

/** What an earlier attempt saved of a run, which this one goes through again before it does anything new. */
export interface History {
  /** How many saved steps are still to be gone through. It only falls. */
  readonly unmatched: number;
  /** Resolves once none is left. */
  readonly caughtUp: Promise<unknown>;
}

export interface Counting {
  /** Counts the time of a deadline that has no other above it, and so of all below. By default the process's own. */
  readonly clock?: Clock | undefined;
  /** When a deadline that has no other above it is over by `clock`, whatever its own timeout. */
  readonly endsAt?: number | undefined;
  /** The own timeout counts only from `begin`. What is above can end the deadline before. */
  readonly beginsLater?: boolean;
  /**
   * Of a task whose time an earlier attempt began. While any of it is left, no end counts, own or inherited. The own
   * timeout is then only a guard, for a task that goes on and on. It is looked at once per timeout, and counted anew
   * from then if the going through got further meanwhile. So it stops a task between one and two timeouts after the last
   * step that was matched, or after the task was entered again or its driver was opened where that is later.
   */
  readonly history?: History | undefined;
}

/** Wall time includes synchronous preparation, even when the timer cannot run until later. */
export class Deadline<T> {
  readonly #revoked = new AbortController();
  readonly #cancelled: AbortSignal;
  readonly #controller = new AbortController();
  readonly signal: AbortSignal;
  readonly #clock: Clock;
  readonly #history: History | undefined;
  readonly #madeAt: number;
  #inherited: number;
  #beganAt: number | undefined;
  /** From when the guard of a history counts, and how much of the history was left then. Absent, it is to count anew. */
  #guardedAt = 0;
  #unmatched: number | undefined;
  #isObserved = false;
  #timeoutMs = Infinity;
  #outcome?: { value: T } | { error: QuasitError };
  #timer: NodeJS.Timeout | undefined;

  constructor(
    timeoutMs: number,
    parent: AbortSignal | Deadline<T>,
    { clock = processClock, endsAt = Infinity, beginsLater = false, history }: Counting = {},
  ) {
    this.#clock = parent instanceof Deadline ? parent.#clock : clock;
    this.#madeAt = this.#clock.now();
    this.#beganAt = beginsLater ? undefined : this.#madeAt;
    this.#history = history;
    // Only the public remaining time rounds up. Descendants inherit the absolute deadline.
    this.#inherited = parent instanceof Deadline ? parent.#endsAt(this.#madeAt) : endsAt;
    const signal = parent instanceof Deadline ? parent.signal : parent;
    this.#cancelled = AbortSignal.any([signal, this.#controller.signal]);
    this.signal = AbortSignal.any([this.#cancelled, this.#revoked.signal]);
    this.tighten(timeoutMs);
    void history?.caughtUp.then(() => {
      this.#schedule();
    });
  }

  tighten(timeoutMs: number) {
    this.#timeoutMs = Math.min(this.#timeoutMs, timeoutMs);
    this.#schedule();
  }

  /** Count the own timeout from `at`, or from when this was made. One that has begun goes on as it is. */
  begin(at = this.#madeAt) {
    this.#beganAt ??= at;
    this.#schedule();
  }

  /**
   * Go on with the time that an earlier attempt began and that is over at `endsAt`. No more than the own timeout is
   * left of it from when this was made, however far the clock was set back since.
   */
  restore(endsAt: number) {
    this.#inherited = Math.min(this.#inherited, endsAt);
    this.#beganAt = this.#madeAt;
    this.#unmatched = undefined;
    this.#schedule();
  }

  /**
   * Count the own timeout again from now, still within every ancestor's deadline. A stopped deadline stays stopped. Of a
   * time that an earlier attempt began, only the guard counts again.
   */
  restart() {
    if (this.remaining() === 0) {
      this.expire();
    }
    if (this.signal.aborted) {
      return;
    }
    if (this.#history) {
      this.#unmatched = undefined;
    } else {
      this.#beganAt = this.#clock.now();
    }
    this.#schedule();
  }

  /** All of an own timeout that has not begun is left. */
  #endsAt(now: number) {
    return Math.min(this.#inherited, (this.#beganAt ?? now) + this.#timeoutMs);
  }

  get #isInHistory() {
    return (this.#history?.unmatched ?? 0) > 0;
  }

  /**
   * What is left of the guard: all of it until the time has begun. Only a timer asks, so that a busy process does not end
   * what gets further.
   */
  #guardLeft() {
    const now = this.#clock.now();
    const unmatched = this.#history?.unmatched;
    if (this.#beganAt === undefined || unmatched !== this.#unmatched) {
      this.#guardedAt = now;
      this.#unmatched = unmatched;
    }
    return Math.max(0, Math.ceil(this.#guardedAt + this.#timeoutMs - now));
  }

  #schedule() {
    clearTimeout(this.#timer);
    const arm = () => {
      if (this.#cancelled.aborted || this.#isObserved) {
        return;
      }
      const left = this.#isInHistory ? this.#guardLeft() : this.remaining();
      if (left === 0) {
        this.expire();
      } else {
        this.#timer = setTimeout(arm, Math.min(left, 2147483647));
      }
    };
    arm();
  }

  /** All of the own timeout while the deadline is in its history. */
  remaining() {
    if (this.#isInHistory) {
      return this.#timeoutMs;
    }
    const now = this.#clock.now();
    return Math.max(0, Math.ceil(this.#endsAt(now) - now));
  }

  private expire() {
    clearTimeout(this.#timer);
    this.#controller.abort(new Stop(codes.timeout, "Invocation timed out"));
  }

  exhaust(key: string) {
    this.#controller.abort(new Stop(codes.limit, "Exceeded " + key));
  }

  check() {
    if (this.remaining() === 0) {
      this.expire();
    }
    if (this.signal.aborted) {
      throw failure(this.signal);
    }
  }

  /** Revoke handles immediately. Preserve a known outcome if cancellation interrupts cleanup. */
  finish(outcome: { value: T } | { error: QuasitError }) {
    if (this.#cancelled.aborted) {
      return;
    }
    this.#outcome = outcome;
    this.#revoked.abort();
    if ("error" in outcome && (outcome.error.code === codes.timeout || outcome.error.code === codes.cancelled)) {
      this.#controller.abort();
    }
  }

  /** Rejects with what stops the deadline while its task goes on. Never settles if the outcome of the task is known first. */
  stopped(): Promise<never> {
    const { promise, reject } = Promise.withResolvers<never>();
    addAbortListener(this.#cancelled, () => {
      if (!this.#outcome) {
        reject(failure(this.#cancelled));
      }
    });
    return promise;
  }

  /** What a task that ended or was stopped came to: what was known of it first. */
  outcome(): { value: T } | { error: QuasitError } {
    return this.#outcome ?? { error: failure(this.signal) };
  }

  /** The caller can leave before uncooperative work settles. The engine still tracks cleanup. */
  async observe(work: Promise<T>) {
    const stopped = Promise.withResolvers<T>();
    const onAbort = () => {
      if (!this.#outcome) {
        stopped.reject(failure(this.#cancelled));
      } else if ("error" in this.#outcome) {
        stopped.reject(this.#outcome.error);
      } else {
        // History still needs the validated snapshot after disposal. Deliver a detached copy on early exit.
        stopped.resolve(structuredClone(this.#outcome.value));
      }
    };
    const listener = addAbortListener(this.#cancelled, onAbort);
    try {
      return await Promise.race([work, stopped.promise]);
    } finally {
      this.#isObserved = true;
      clearTimeout(this.#timer);
      listener[Symbol.dispose]();
    }
  }
}
