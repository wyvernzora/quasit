import { useCallback, useEffect, useRef, useState } from "react";

import { describe } from "./api.js";
import { type Outcome, type PollState, requestLog, settle } from "./poll-state.js";

/**
 * Load `load` once for each `key`, and again every `ms` while `active` and the page is visible, never starting a
 * request while one for the same key is in flight, and keep its latest answer or failure. A new key drops the answer
 * for the old one, and an answer to a request made before the latest is ignored. `reload` reads again at once.
 */
export function usePoll<T>(load: () => Promise<T>, ms: number, active: boolean, key: string) {
  const [state, setState] = useState<PollState<T>>({ key });
  const loader = useRef(load);
  loader.current = load;
  const [log] = useState(requestLog);
  const read = useCallback(
    (force: boolean) => {
      const request = log.begin(key, force);
      if (request === undefined) return;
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
    read(false);
  }, [read]);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") read(false);
    }, ms);
    return () => {
      clearInterval(timer);
    };
  }, [read, ms, active]);
  const reload = useCallback(() => {
    read(true);
  }, [read]);
  return { ...(state.key === key ? state : {}), reload };
}

/** State kept in `localStorage` under `key`, so a reload of the page keeps it. */
export function useStored<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    const kept = localStorage.getItem(key);
    return kept === null ? initial : (JSON.parse(kept) as T);
  });
  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(value));
  }, [key, value]);
  return [value, setValue] as const;
}

/** A value as indented JSON, for showing it as text. */
export const pretty = (value: unknown) => JSON.stringify(value, null, 2);
