import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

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
      startRead({ log, key, force, readFor, loader, setState });
    },
    [key],
  );
  useEffect(() => poll({ read, ms, active, key, readFor }), [read, ms, active, key]);
  const reload = useCallback(() => {
    read(true);
  }, [read]);
  return { ...(state.key === key ? state : {}), reload };
}

/** A read about to start: the log of requests, the key, whether it is forced, and where its answer goes. */
interface ReadStart<T> {
  readonly log: ReturnType<typeof requestLog>;
  readonly key: string;
  readonly force: boolean;
  readonly readFor: RefObject<string | undefined>;
  readonly loader: RefObject<() => Promise<T>>;
  readonly setState: Dispatch<SetStateAction<PollState<T>>>;
}

/** Start a read for `key` unless the log refuses it, and settle the state with its outcome. */
function startRead<T>({ log, key, force, readFor, loader, setState }: ReadStart<T>) {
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
}

/** How a poll reads: the read, its interval, whether it is active, the key, and the key last read. */
interface PollPlan {
  readonly read: (force: boolean) => void;
  readonly ms: number;
  readonly active: boolean;
  readonly key: string;
  readonly readFor: RefObject<string | undefined>;
}

/** Read as the plan says, returning what stops the interval when there is one. */
function poll({ read, ms, active, key, readFor }: PollPlan) {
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

/** Narrower than Tailwind's `md`, as its `max-md` variant is. */
const phone = "(width < 48rem)";

function onPhoneChange(told: () => void) {
  const query = matchMedia(phone);
  query.addEventListener("change", told);
  return () => {
    query.removeEventListener("change", told);
  };
}

/** Whether the window is as narrow as a phone's now. A page that is rendered to text, as tests do, has no window. */
export const useIsPhone = () =>
  useSyncExternalStore(
    onPhoneChange,
    () => matchMedia(phone).matches,
    () => false,
  );
