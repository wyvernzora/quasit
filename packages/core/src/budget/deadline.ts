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

export interface Counting {
  /** Counts the time of a deadline that has no other above it, and so of all below. By default the process's own. */
  readonly clock?: Clock | undefined;
  /** When a deadline that has no other above it is over by `clock`, whatever its own timeout. */
  readonly endsAt?: number | undefined;
  /** The own timeout counts only from `begin`. What is above can end the deadline before. */
  readonly beginsLater?: boolean;
}

/** Wall time includes synchronous preparation, even when the timer cannot run until later. */
export class Deadline<T> {
  readonly #revoked = new AbortController();
  readonly #cancelled: AbortSignal;
  readonly #controller = new AbortController();
  readonly signal: AbortSignal;
  readonly #clock: Clock;
  readonly #inherited: number;
  readonly #madeAt: number;
  #beganAt: number | undefined;
  #timeoutMs = Infinity;
  #outcome?: { value: T } | { error: QuasitError };
  #timer: NodeJS.Timeout | undefined;

  constructor(
    timeoutMs: number,
    parent: AbortSignal | Deadline<T>,
    { clock = processClock, endsAt = Infinity, beginsLater = false }: Counting = {},
  ) {
    this.#clock = parent instanceof Deadline ? parent.#clock : clock;
    this.#madeAt = this.#clock.now();
    this.#beganAt = beginsLater ? undefined : this.#madeAt;
    // Only the public remaining time rounds up. Descendants inherit the absolute deadline.
    this.#inherited = parent instanceof Deadline ? parent.#endsAt(this.#madeAt) : endsAt;
    const signal = parent instanceof Deadline ? parent.signal : parent;
    this.#cancelled = AbortSignal.any([signal, this.#controller.signal]);
    this.signal = AbortSignal.any([this.#cancelled, this.#revoked.signal]);
    this.tighten(timeoutMs);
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

  /** Count the own timeout again from now, still within every ancestor's deadline. A stopped deadline stays stopped. */
  restart() {
    if (this.remaining() === 0) {
      this.expire();
    }
    if (this.signal.aborted) {
      return;
    }
    this.#beganAt = this.#clock.now();
    this.#schedule();
  }

  /** All of an own timeout that has not begun is left. */
  #endsAt(now: number) {
    return Math.min(this.#inherited, (this.#beganAt ?? now) + this.#timeoutMs);
  }

  #schedule() {
    clearTimeout(this.#timer);
    const arm = () => {
      if (this.#cancelled.aborted) {
        return;
      }
      const left = this.remaining();
      if (left === 0) {
        this.expire();
      } else {
        this.#timer = setTimeout(arm, Math.min(left, 2147483647));
      }
    };
    arm();
  }

  remaining() {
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
      clearTimeout(this.#timer);
      listener[Symbol.dispose]();
    }
  }
}
