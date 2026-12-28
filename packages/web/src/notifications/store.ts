import type { RunSummary } from "../api/client.js";
import { isTime, storedValue } from "../reads/stored.js";

import { seenTime, unseenRuns } from "./attention.js";
import { type AttentionState, read, set, subscribe } from "./store-state.js";

/** How often the failed runs are read while the page is visible. */
export const attentionMs = 60_000;

/** Where the browser keeps the seen time. */
export const seenKey = "quasit.notifications.seen";

/** What the store holds: the failed runs last read and the day's start then, why the last read failed, the seen time. */
export interface Attention {
  readonly runs?: readonly RunSummary[];
  readonly since?: number;
  readonly error?: string;
  readonly seen?: number;
}

export interface Needs {
  readonly load: () => Promise<{ readonly runs: readonly RunSummary[] }>;
  readonly now: () => number;
  readonly visible: () => boolean;
  readonly storage: Pick<Storage, "getItem" | "setItem">;
}

/** The failed runs that need attention now: none until a read has answered. */
export const unseen = ({ runs, since, seen }: Attention) =>
  runs === undefined || since === undefined ? [] : unseenRuns(runs, since, seen);

// ponytail: seen is per browser, kept in its `localStorage`; the server keeps none.
const keptSeen = (storage: Needs["storage"]) =>
  storedValue<number | undefined>(storage.getItem(seenKey), undefined, isTime);

/** Read now and every `attentionMs` while the page is visible, returning what stops it. */
function startReading(store: AttentionState, options: Needs) {
  const { visible } = options;
  read(store, options);
  const timer = setInterval(() => {
    if (visible()) {
      read(store, options);
    }
  }, attentionMs);
  return () => {
    clearInterval(timer);
  };
}

/** Mark the failed runs listed now as seen, never lowering a newer time, and say how many they were. */
function markSeen(store: AttentionState, storage: Needs["storage"]) {
  const listed = unseen(store.state);
  if (listed.length === 0) {
    return 0;
  }
  // Another page of this browser may have marked newer runs since this one read: its time is never lowered.
  const seen = Math.max(seenTime(listed), keptSeen(storage) ?? -Infinity);
  storage.setItem(seenKey, JSON.stringify(seen));
  set(store, { ...store.state, seen });
  return listed.length;
}

/**
 * The failed runs that need attention, for the badge and the Notifications screen. `start` reads them at once and then
 * every minute while the page is visible; `read` reads at once. A read does not start while one is in flight. The
 * day's start is worked out at each read, so the day moves on at midnight. A read that fails keeps what the last one
 * answered, and the next turn reads again.
 */
export function attentionStore({ load, now, visible, storage }: Needs) {
  const kept = keptSeen(storage);
  const store: AttentionState = {
    state: kept === undefined ? {} : { seen: kept },
    reading: false,
    listeners: new Set(),
  };
  const options = { load, now, visible, storage };
  return {
    snapshot: () => store.state,
    subscribe: (listener: () => void) => subscribe(store.listeners, listener),
    read: () => {
      read(store, options);
    },
    /** Read now and every minute while the page is visible, until the returned stop is called. */
    start() {
      return startReading(store, options);
    },
    /** Mark the failed runs listed now as seen and say how many they were. */
    markSeen() {
      return markSeen(store, storage);
    },
  };
}

export type AttentionStore = ReturnType<typeof attentionStore>;
