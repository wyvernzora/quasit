import { useCallback, useEffect, useRef, useState } from "react";

import { describe } from "../api/client.js";

import { type Outcome, type PollState, reads, requestLog, settle } from "./poll-state.js";
import { type Accepts, storedValue } from "./stored.js";

/**
 * Load `load` for `key` and keep its latest answer or failure. With no interval, `ms` 0, it loads once for each key.
 * With one it loads only while `active`: when it becomes active, and every `ms` while the page is visible, never
 * starting a request while one for the same key is in flight. A new key drops the answer for the old one, and an
 * answer to a request made before the latest is ignored. `reload` reads again at once.
 */
export function usePoll<T>(load: () => Promise<T>, ms: number, active: boolean, key: string) {
  const [state, setState] = useState<PollState<T>>({ key });
  const loader = useRef(load);
  loader.current = load;
  const [log] = useState(requestLog);
  // The key last read, so that with no interval a key is read once, however often `active` or the interval change.
  const readFor = useRef<string>(undefined);
  const read = useCallback(
    (force: boolean) => {
      const request = log.begin(key, force);
      if (request === undefined) {
        return;
      }
      readFor.current = key;
      const settled = (outcome: Outcome<T>) => {
        const latest = log.end(request);
        setState(previous => settle(previous, key, latest, outcome));
      };
      loader.current().then(
        data => {
          settled({ data });
        },
        (error: unknown) => {
          settled({ error: describe(error) });
        },
      );
    },
    [key],
  );
  useEffect(() => {
    if (!reads(ms, active)) {
      return;
    }
    if (ms === 0) {
      if (readFor.current !== key) {
        read(false);
      }
      return;
    }
    read(false);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        read(false);
      }
    }, ms);
    return () => {
      clearInterval(timer);
    };
  }, [read, ms, active, key]);
  const reload = useCallback(() => {
    read(true);
  }, [read]);
  return { ...(state.key === key ? state : {}), reload };
}

/**
 * State kept in `localStorage` under `key`, so a reload of the page keeps it. What is kept is read only when it is the
 * shape the reader `accepts`, and otherwise as nothing kept.
 */
export function useStored<T>(key: string, initial: T, accepts: Accepts<T>) {
  const [value, setValue] = useState<T>(() => storedValue(localStorage.getItem(key), initial, accepts));
  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(value));
  }, [key, value]);
  return [value, setValue] as const;
}

/** A value as indented JSON, for showing it as text. */
export const pretty = (value: unknown) => JSON.stringify(value, null, 2);
