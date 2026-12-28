import { describe, type RunSummary } from "../api/client.js";
import { isTime, storedValue } from "../reads/stored.js";

import { dayStart, seenTime, unseenRuns } from "./attention.js";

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

interface Needs {
  readonly load: () => Promise<{ readonly runs: readonly RunSummary[] }>;
  readonly now: () => number;
  readonly visible: () => boolean;
  readonly storage: Pick<Storage, "getItem" | "setItem">;
}

/** The failed runs that need attention now: none until a read has answered. */
export const unseen = ({ runs, since, seen }: Attention) =>
  runs === undefined || since === undefined ? [] : unseenRuns(runs, since, seen);

/**
 * The failed runs that need attention, for the badge and the Notifications screen. `start` reads them at once and then
 * every minute while the page is visible; `read` reads at once. A read does not start while one is in flight. The
 * day's start is worked out at each read, so the day moves on at midnight. A read that fails keeps what the last one
 * answered, and the next turn reads again.
 */
export function attentionStore({ load, now, visible, storage }: Needs) {
  // ponytail: seen is per browser, kept in its `localStorage`; the server keeps none.
  const keptSeen = () => storedValue<number | undefined>(storage.getItem(seenKey), undefined, isTime);
  const kept = keptSeen();
  let state: Attention = kept === undefined ? {} : { seen: kept };
  let reading = false;
  const listeners = new Set<() => void>();
  const set = (next: Attention) => {
    state = next;
    for (const listener of listeners) {
      listener();
    }
  };
  const read = () => {
    if (reading) {
      return;
    }
    reading = true;
    const since = dayStart(now());
    load().then(
      ({ runs }) => {
        reading = false;
        set({ runs, since, ...(state.seen !== undefined && { seen: state.seen }) });
      },
      (error: unknown) => {
        reading = false;
        set({ ...state, error: describe(error) });
      },
    );
  };
  return {
    snapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    read,
    /** Read now and every minute while the page is visible, until the returned stop is called. */
    start() {
      read();
      const timer = setInterval(() => {
        if (visible()) {
          read();
        }
      }, attentionMs);
      return () => {
        clearInterval(timer);
      };
    },
    /** Mark the failed runs listed now as seen and say how many they were. */
    markSeen() {
      const listed = unseen(state);
      if (listed.length === 0) {
        return 0;
      }
      // Another page of this browser may have marked newer runs since this one read: its time is never lowered.
      const seen = Math.max(seenTime(listed), keptSeen() ?? -Infinity);
      storage.setItem(seenKey, JSON.stringify(seen));
      set({ ...state, seen });
      return listed.length;
    },
  };
}

export type AttentionStore = ReturnType<typeof attentionStore>;
