import { useEffect, useRef, useState } from "react";

import { describe } from "../api/client.js";

import type { PollState } from "./poll-state.js";

/** What a workflow's page reads for: the workflow open while the screens show, or none while they are hidden or none is open. */
export const pageReads = (active: boolean, id: string | undefined) => (active ? id : undefined);

/** Start `load` for `key` and hand `set` what it answers, unless the stop it returns was called first. */
export function readFor<T>(load: () => Promise<T>, key: string, set: (state: PollState<T>) => void) {
  let wanted = true;
  load().then(
    data => {
      if (wanted) {
        set({ key, data });
      }
    },
    (error: unknown) => {
      if (wanted) {
        set({ key, error: describe(error) });
      }
    },
  );
  return () => {
    wanted = false;
  };
}

interface Read {
  readonly error?: string;
  readonly reload: () => void;
}

/** The first of `reads`, each by what it reads, that failed: what, why, and how to read it again. */
export function firstFailure(reads: readonly (readonly [string, Read])[]) {
  const failed = reads.find(([, read]) => read.error !== undefined);
  return failed && { what: failed[0], error: failed[1].error ?? "", onRetry: failed[1].reload };
}

/**
 * Read each time `key` changes to one that is not `undefined`, and again on `reload`. An answer that arrives after the
 * key changed is dropped, and the answer held for a key stays shown while it is read again.
 */
export function useRead<T>(load: () => Promise<T>, key: string | undefined) {
  const [state, setState] = useState<PollState<T>>();
  const [round, setRound] = useState(0);
  const loader = useRef(load);
  loader.current = load;
  useEffect(() => {
    if (key === undefined) {
      return;
    }
    return readFor(loader.current, key, setState);
  }, [key, round]);
  const reload = () => {
    setRound(previous => previous + 1);
  };
  return { ...(state !== undefined && state.key === key && state), reload };
}
