import { addAbortListener } from "node:events";

import { codes, QuasitError } from "@quasit/core";

import type { Metrics } from "../driver/metrics.js";

type Waiter = PromiseWithResolvers<undefined>;

const cancelled = () => new QuasitError(codes.cancelled, "Session request cancelled");

/**
 * The sessions opening, active or idle across every caller of one driver. A request past the cap waits first in,
 * first out and holds nothing meanwhile, so a burst of runs queues for the provider instead of failing.
 */
export class SessionPool {
  readonly #waiting = new Set<Waiter>();
  #max: number;

  constructor(
    max: number,
    readonly stats: Metrics["stats"],
  ) {
    this.#max = max;
  }

  /** No session is closed: past a lowered cap, requests wait until enough sessions have ended. */
  resize(max: number) {
    this.#max = max;
    this.#grant();
  }

  /** A request whose signal has aborted never keeps one, even when it is granted in the same tick. */
  async take(signal?: AbortSignal) {
    if (signal?.aborted) {
      throw cancelled();
    }
    if (this.stats.active < this.#max) {
      this.stats.active++;
      return;
    }
    const waiter = Promise.withResolvers<undefined>();
    const listener =
      signal &&
      addAbortListener(signal, () => {
        this.#leave(waiter, cancelled());
      });
    this.#waiting.add(waiter);
    this.stats.waiting++;
    try {
      await waiter.promise;
    } finally {
      listener?.[Symbol.dispose]();
    }
    // release() takes a waiter off the queue before it resumes, so an abort in between reaches no listener.
    if (signal?.aborted) {
      this.release();
      throw cancelled();
    }
  }

  /** Hand a freed slot straight to the oldest waiter, so a later request cannot overtake it. */
  release() {
    this.stats.active--;
    this.#grant();
  }

  /** Give the oldest waiters every slot under the cap. */
  #grant() {
    for (const waiter of this.#waiting) {
      if (this.stats.active >= this.#max) {
        return;
      }
      this.#waiting.delete(waiter);
      this.stats.waiting--;
      this.stats.active++;
      waiter.resolve(undefined);
    }
  }

  close() {
    for (const waiter of this.#waiting) {
      this.#leave(waiter, new QuasitError(codes.closed, "Runtime closed"));
    }
  }

  #leave(waiter: Waiter, error: QuasitError) {
    if (!this.#waiting.delete(waiter)) {
      return;
    }
    this.stats.waiting--;
    waiter.reject(error);
  }
}
