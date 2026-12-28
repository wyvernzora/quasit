import { useSyncExternalStore } from "react";

import { shortRun } from "../../runs/words.js";

import { clearTests } from "./store.js";

/**
 * The run a task's test panel was opened from: its ID, whether the Input select shows it or Typed, whether its input
 * and answers are still to be taken into the panel, and whether the input is still to take the focus.
 */
export interface TestSource {
  readonly runId: string;
  readonly choice: "run" | "typed";
  readonly pending: boolean;
  readonly focus: boolean;
}

// ponytail: the source run is held only while the page is loaded; a reload returns to typed input and the default
// modes, and keeps the typed text as the panel always does.
const sources = new Map<string, TestSource>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const change = (task: string, source: TestSource | undefined) => {
  if (source) {
    sources.set(task, source);
  } else {
    sources.delete(task);
  }
  for (const listener of listeners) {
    listener();
  }
};

/** The run `task`'s panel was opened from, none until one is. */
export const sourceOf = (task: string) => sources.get(task);

/**
 * Open `task`'s panel with `runId`: its input and answers are to be taken once it is read, the input focused, and the
 * results of the tests run before are removed.
 */
export function openFromRun(task: string, runId: string) {
  clearTests(task);
  change(task, { runId, choice: "run", pending: true, focus: true });
}

/**
 * Show Typed in the Input select. Once the run's input and answers were taken, that changes nothing else; before,
 * the run is dropped, so that nothing is taken from it later, and this says so.
 */
export function chooseTyped(task: string) {
  const source = sources.get(task);
  if (source) {
    change(task, source.pending ? undefined : { ...source, choice: "typed" });
  }
  return source?.pending === true;
}

/** The run's input and answers were taken into the panel, or its input took the focus. */
export function settled(task: string, what: "pending" | "focus") {
  const source = sources.get(task);
  if (source?.[what]) {
    change(task, { ...source, [what]: false });
  }
}

/** The source of `task`'s panel, for a component, which renders again when it changes. */
export const useSourceOf = (task: string) => useSyncExternalStore(subscribe, () => sourceOf(task));

/** The toast when a panel is opened from a run, with the run's ID as the run screens word it. */
export const openedText = (runId: string) =>
  "Test opened with run " + shortRun(runId) + "’s input. Nothing has run. Recorded answers are offered as pins.";
