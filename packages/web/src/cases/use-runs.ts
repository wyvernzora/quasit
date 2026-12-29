import { useEffect, useState } from "react";

import { testReadiness } from "../draft/check.js";
import { useDraftState } from "../draft/store.js";
import { unread } from "../task/test-panel/wait.js";

import type { SavedCase } from "./list.js";
import { runAll } from "./results.js";

/** What a view says once the cases it ran have ended, which it does not after it was left. */
type Said = (count: { readonly passed: number; readonly ran: number }) => void;

/** Runs a view's cases and tells `changed` whether any run: while it waits for some it starts no others. */
export function caseRunner(changed: (running: boolean) => void) {
  let current: AbortController | undefined;
  const run = (cases: readonly SavedCase[], said?: Said) => {
    if (current) {
      return;
    }
    const { signal } = (current = new AbortController());
    changed(true);
    void runAll(cases, signal)
      .finally(() => {
        current = undefined;
        changed(false);
      })
      .then(count => {
        if (count && !signal.aborted) {
          said?.(count);
        }
      });
  };
  const leave = () => {
    current?.abort();
  };
  return { run, leave };
}

/**
 * How a view runs cases, no longer waited for once it is left: `run`, why the draft keeps a case from running, in the
 * test panel's words, and whether the buttons are off, for that or while cases run.
 */
export function useCaseRuns() {
  const [running, setRunning] = useState(false);
  const [{ run, leave }] = useState(() => caseRunner(setRunning));
  useEffect(() => leave, []);
  const draft = useDraftState();
  const waiting = unread({ contracts: "read", check: testReadiness(draft), source: undefined }, false);
  return { run, waiting, off: running || waiting !== undefined };
}
