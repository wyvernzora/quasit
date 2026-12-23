import { useCallback, useEffect, useRef, useState } from "react";

import { describe } from "./api.js";
import { type Outcome, settle } from "./poll-state.js";

/**
 * Load once for each `key`, and again every `ms` while `active` and the page is visible, keeping the latest answer or
 * failure. A new key drops the answer for the old one, and an answer to a request made before the latest is ignored.
 */
export function usePoll<T>(load: () => Promise<T>, ms: number, active: boolean, key: string) {
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>({ key });
  const loader = useRef(load);
  loader.current = load;
  const requests = useRef(0);
  const reload = useCallback(() => {
    const request = ++requests.current;
    const settled = (outcome: Outcome<T>) => {
      const latest = request === requests.current;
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
  }, [key]);
  useEffect(reload, [reload]);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") reload();
    }, ms);
    return () => {
      clearInterval(timer);
    };
  }, [reload, ms, active]);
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
