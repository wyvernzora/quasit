import type { TaskDriver } from "../task/driver.js";

/** Stop admission on close, drain admitted work and close each owned driver once. */
export class Admission {
  readonly #active = new Set<Promise<void>>();
  readonly #shutdown = new AbortController();
  readonly signal: AbortSignal = this.#shutdown.signal;
  #closing: Promise<void> | undefined;

  constructor(private readonly drivers: readonly TaskDriver[]) {}

  /** Reserve a slot and return its release, or nothing once the engine is closing. */
  reserve() {
    if (this.#closing) {
      return undefined;
    }
    const done = Promise.withResolvers<undefined>();
    this.#active.add(done.promise);
    return () => {
      this.#active.delete(done.promise);
      done.resolve(undefined);
    };
  }

  /** Combine a caller's signal with engine shutdown. */
  link(signal?: AbortSignal) {
    return signal ? AbortSignal.any([signal, this.signal]) : this.signal;
  }

  /** Stop admission before reading `options`, whose getters may try to start another run. */
  close(options?: { cancel?: boolean }) {
    this.#closing ??= this.#drain();
    if (options?.cancel) {
      this.#shutdown.abort();
    }
    return this.#closing;
  }

  async #drain() {
    await Promise.all(this.#active);
    const owned = new Set(this.drivers);
    const results = await Promise.allSettled(Array.from(owned, async driver => driver.close()));
    const errors = results.filter(result => result.status === "rejected").map(result => result.reason as unknown);
    if (errors.length) {
      throw new AggregateError(errors, "Driver shutdown failed");
    }
  }
}
