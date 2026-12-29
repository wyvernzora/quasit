import { useSyncExternalStore } from "react";

import { describe, unanswered } from "../../api/client.js";
import { type RunStart, startRun } from "../../api/runs.js";
import { overlayBody } from "../../draft/check.js";
import { draftState } from "../../draft/store.js";
import { mayHaveStartedText } from "../../runs/words.js";
import { shortName } from "../../tasks/sets.js";
import { refusedText } from "../../workflows/actions.js";

/**
 * A test a task's panel started: its number, counted on from the first of the page, the run it is, and the targets
 * pinned when it started, whose answered calls it words as pinned whichever entry answered them, and whether it ran
 * against the draft, sending its files.
 */
export interface TestResult {
  readonly n: number;
  readonly runId: string;
  readonly pinned: ReadonlySet<string>;
  readonly draft?: true;
}

// ponytail: the last five tests of a task are kept; older ones are in the Runs screens.
export const keptTests = 5;

/**
 * The tests of each task started since the page was loaded, newest first, and the requests in flight, kept outside
 * any component so that leaving the task's page or its tab finds them as they were; and what re-renders on a change.
 */
const results = new Map<string, readonly TestResult[]>();
/** The number of each task's last test, which outlives the tests it numbered when they are removed. */
const numbered = new Map<string, number>();
const inFlight = new Map<string, Promise<unknown>>();
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) {
    listener();
  }
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const none: readonly TestResult[] = [];
const nothingPinned: ReadonlySet<string> = new Set();

/** The tests started for `task`, newest first, the last five of them. */
export const testsOf = (task: string) => results.get(task) ?? none;

/** Keep a test started for `task` as the newest, numbered after the one before it. */
export function addTest(task: string, runId: string, pinned = nothingPinned, draft = false) {
  const n = (numbered.get(task) ?? 0) + 1;
  numbered.set(task, n);
  results.set(task, [{ n, runId, pinned, ...(draft && { draft }) }, ...testsOf(task)].slice(0, keptTests));
  changed();
}

/** Remove the tests listed for `task`, as choosing a run does; their runs stay in the Runs screens. */
export function clearTests(task: string) {
  results.delete(task);
  changed();
}

/**
 * Start a test of `task` with `body` and keep it once the server answers, settling on the run's ID or the refusal.
 * The body carries the draft's files as the page has them when it changes any, and the test keeps that it ran against
 * the draft. While a request for the task waits for its answer, another sends nothing and settles on `undefined`.
 */
export function startTest(
  task: string,
  body: RunStart,
  pinned = nothingPinned,
): Promise<{ runId: string } | { error: unknown } | undefined> {
  if (inFlight.has(task)) {
    return Promise.resolve(undefined);
  }
  const overlay = overlayBody(draftState().files);
  const request = startRun({ ...body, ...overlay })
    .then(({ runId }) => {
      if (runId === undefined) {
        throw new TypeError("The answer names no run.");
      }
      addTest(task, runId, pinned, overlay.overlay !== undefined);
      return { runId };
    })
    // Also an answer that is not JSON or names no run: either may still have started one.
    .catch((error: unknown) => ({ error }))
    .finally(() => {
      inFlight.delete(task);
      changed();
    });
  inFlight.set(task, request);
  changed();
  return request;
}

/** The tests of `task` and whether one is being started, for a component, which renders again when they change. */
export function useTests(task: string) {
  const tests = useSyncExternalStore(subscribe, () => testsOf(task));
  const starting = useSyncExternalStore(subscribe, () => inFlight.has(task));
  return { tests, starting };
}

/** Why no test of `task` is known to have started: the server's refusal, or that it did not answer, so one may have. */
export const refusalText = (error: unknown, task: string) =>
  unanswered(error) ? mayHaveStartedText(shortName(task)) : refusedText(describe(error));
