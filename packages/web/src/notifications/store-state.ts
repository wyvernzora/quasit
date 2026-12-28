import { describe } from "../api/client.js";

import { dayStart } from "./attention.js";
import type { Attention, Needs } from "./store.js";

/** What an attention store's functions share: what it holds, whether a read is in flight, and who listens. */
export interface AttentionState {
  state: Attention;
  reading: boolean;
  readonly listeners: Set<() => void>;
}

/** Hold `next` and tell every listener. */
export function set(store: AttentionState, next: Attention) {
  store.state = next;
  for (const listener of store.listeners) {
    listener();
  }
}

/** Read the failed runs unless a read is in flight, keeping the seen time, or the last answer when it fails. */
export function read(store: AttentionState, { load, now }: Pick<Needs, "load" | "now">) {
  if (store.reading) {
    return;
  }
  store.reading = true;
  const since = dayStart(now());
  load().then(
    ({ runs }) => {
      store.reading = false;
      set(store, { runs, since, ...(store.state.seen !== undefined && { seen: store.state.seen }) });
    },
    (error: unknown) => {
      store.reading = false;
      set(store, { ...store.state, error: describe(error) });
    },
  );
}

/** Add `listener`, returning what removes it. */
export function subscribe(listeners: Set<() => void>, listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
