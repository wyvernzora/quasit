import { addAbortListener } from "node:events";

import type { Deadline } from "../budget/deadline.js";
import type { JsonObject } from "../json.js";

type Release = () => void;

/**
 * The calls one invocation has in flight. A call past the limit waits its turn and holds nothing meanwhile, so a
 * wide fan-out runs in order instead of failing, and the callee's own clock starts only once it leaves the queue.
 */
export class CallSlots {
  #active = 0;
  readonly #waiting = new Set<Release>();

  constructor(
    readonly limit: number,
    readonly deadline: Deadline<JsonObject>,
  ) {}

  /** A free slot, or nothing when the call must wait. */
  take(): Release | undefined {
    if (this.#active >= this.limit) {
      return undefined;
    }
    this.#active++;
    return () => {
      this.#release();
    };
  }

  /** Wait first in, first out. Fail as the caller would once the caller stops, and never start afterwards. */
  wait(): Promise<Release> {
    const { promise, resolve, reject } = Promise.withResolvers<Release>();
    const grant = () => {
      listener[Symbol.dispose]();
      resolve(() => {
        this.#release();
      });
    };
    const listener = addAbortListener(this.deadline.signal, () => {
      this.#waiting.delete(grant);
      try {
        this.deadline.check();
      } catch (error) {
        reject(error);
      }
    });
    this.#waiting.add(grant);
    return promise;
  }

  /** Hand the slot straight to the oldest waiter, so a later call cannot overtake it. */
  #release() {
    const [next] = this.#waiting;
    if (!next) {
      this.#active--;
      return;
    }
    this.#waiting.delete(next);
    next();
  }
}
