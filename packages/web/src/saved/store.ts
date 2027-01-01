import { useSyncExternalStore } from "react";

export interface Store<Value> {
  readonly snapshot: () => Value;
  readonly subscribe: (listener: () => void) => () => void;
  readonly useSnapshot: () => Value;
}

/** What was read last, and why no later read succeeded, if one failed since. */
export interface Read<Value> {
  readonly value?: Value;
  readonly error?: string;
}

/** A store, and what changes it. `follow` begins with the first listener, and what it returns is called after the last. */
export function createStore<Value>(initial: Value, follow?: () => () => void) {
  let value = initial;
  let unfollow: (() => void) | undefined;
  const listeners = new Set<() => void>();
  const snapshot = () => value;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    if (listeners.size === 1) {
      unfollow = follow?.();
    }
    return () => {
      if (listeners.delete(listener) && listeners.size === 0) {
        unfollow?.();
      }
    };
  };
  const set = (next: Value) => {
    value = next;
    for (const listener of listeners) {
      listener();
    }
  };
  // The third argument is for a page that is rendered to text, as tests do.
  const store: Store<Value> = {
    snapshot,
    subscribe,
    useSnapshot: () => useSyncExternalStore(subscribe, snapshot, snapshot),
  };
  return { store, set };
}
