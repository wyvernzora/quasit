import { addAbortListener } from "node:events";

import { codes, QuasitError } from "./errors.js";

class Stop extends QuasitError {}

/** Only supervisor failures cross this boundary. Host-supplied abort reasons can be private. */
function failure(signal: AbortSignal) {
  return signal.reason instanceof Stop ? signal.reason : new Stop(codes.cancelled, "Invocation cancelled");
}

/** Wall time includes synchronous preparation, even when the timer cannot run until later. */
export class Deadline {
  readonly #controller = new AbortController();
  readonly signal: AbortSignal;
  readonly #started = performance.now();
  #expires = Infinity;
  #finished = false;
  #timer: NodeJS.Timeout | undefined;

  constructor(timeoutMs: number, parent: AbortSignal) {
    this.signal = AbortSignal.any([parent, this.#controller.signal]);
    addAbortListener(this.signal, () => {
      clearTimeout(this.#timer);
    });
    this.tighten(timeoutMs);
  }

  tighten(timeoutMs: number) {
    this.#expires = Math.min(this.#expires, this.#started + timeoutMs);
    clearTimeout(this.#timer);
    const arm = () => {
      if (this.signal.aborted) return;
      const left = this.remaining();
      if (left === 0) this.expire();
      else this.#timer = setTimeout(arm, Math.min(left, 2147483647));
    };
    arm();
  }

  remaining() {
    return Math.max(0, Math.ceil(this.#expires - performance.now()));
  }

  private expire() {
    this.#controller.abort(new Stop(codes.timeout, "Invocation timed out"));
  }

  exhaust(key: string) {
    this.#controller.abort(new Stop(codes.limit, "Exceeded " + key));
  }

  check() {
    if (this.remaining() === 0) this.expire();
    if (this.signal.aborted) throw failure(this.signal);
  }

  /** Stop accepting cancellation after the outcome is known. Revoke children before draining. */
  finish() {
    if (this.signal.aborted) return;
    this.#finished = true;
    this.#controller.abort();
  }

  /** The caller can leave before uncooperative work settles. The engine still tracks cleanup. */
  async observe<T>(task: Promise<T>) {
    const stopped = Promise.withResolvers<never>();
    const onAbort = () => {
      // A normal finish also revokes descendant handles, without replacing the result.
      if (this.#finished) return;
      stopped.reject(failure(this.signal));
    };
    const listener = addAbortListener(this.signal, onAbort);
    try {
      return await Promise.race([task, stopped.promise]);
    } finally {
      listener[Symbol.dispose]();
    }
  }
}
