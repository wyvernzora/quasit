import type { Dependencies } from "./closing.js";

/** A hold on the resources that work runs on. */
export interface Held {
  readonly release: () => void;
}

/** Work that may start once, while every dependency is as ready as it was when the work was prepared. */
export interface Preparation {
  /**
   * Call `initiate`, which starts the work before it returns, and give what it returned. Undefined when the work is
   * unavailable: a dependency was closed since, even if it is ready again, or the preparation was used or released.
   */
  readonly start: <T>(initiate: () => T) => { readonly value: T } | undefined;
  /** Whether every dependency still is as ready, which uses nothing up. */
  readonly isReady: () => boolean;
  /** Release the resources, once the work has ended or is not to start. Only the first call counts. */
  readonly release: () => void;
}

/** Prepare work on every dependency of `closure`, on what `acquire` holds. Undefined when one of them is not ready. */
export function prepare(
  dependencies: Dependencies,
  closure: readonly string[],
  acquire: () => Held,
): Preparation | undefined {
  const captured = new Map(closure.map(id => [id, dependencies.get(id)?.access]));
  if ([...captured.values()].includes(undefined)) {
    return undefined;
  }
  const held = acquire();
  const ready = () => [...captured].every(([id, access]) => dependencies.get(id)?.access === access);
  let used = false;
  let released = false;
  return {
    start(initiate) {
      // Nothing may be awaited between this check and the call: a dependency could close in between.
      if (used || released || !ready()) {
        return undefined;
      }
      used = true;
      return { value: initiate() };
    },
    isReady: () => !released && ready(),
    release() {
      if (!released) {
        released = true;
        held.release();
      }
    },
  };
}
