import { createStore } from "../../saved/store.js";

import type { Refused } from "./refused.js";

/** A test that a task's panel started: its number, the run that it is, and the version of the task that it is of. */
export interface TestResult {
  readonly n: number;
  readonly runId: string;
  readonly versionId: string;
}

interface TaskTests {
  /** The newest first. */
  readonly tests: readonly TestResult[];
  /** The number of the last one, which outlives the tests it numbered when they are removed. */
  readonly last: number;
  /** How often the tests were removed. One that was started before the last time is not listed any more. */
  readonly cleared: number;
  /**
   * The one on its way, from the press of the button until it is known what came of it. It is aborted once its panel is
   * gone, which ends it if it was not sent yet.
   */
  readonly starting?: AbortController | undefined;
  /** Why the last one was not started. */
  readonly refusal?: string | undefined;
  /** What the server had against the values that it was sent, if that is why. */
  readonly refused?: Refused | undefined;
}

// shortcut: the last five tests of a task are kept; older ones are in the Runs screens.
const keptTests = 5;

/** The tests of each task, by its ID, for as long as the page is loaded, so that leaving the task finds them as they were. */
const { store, set } = createStore<ReadonlyMap<string, TaskTests>>(new Map());

const none: TaskTests = { tests: [], last: 0, cleared: 0 };

export const testsOf = (taskId: string) => store.snapshot().get(taskId) ?? none;
export const useTests = (taskId: string) => store.useSnapshot().get(taskId) ?? none;

export function updateTests(taskId: string, change: Partial<TaskTests>) {
  set(new Map(store.snapshot()).set(taskId, { ...testsOf(taskId), ...change }));
}

/** Keep a test as the newest. */
export function addTest(taskId: string, started: Omit<TestResult, "n">) {
  const { tests, last } = testsOf(taskId);
  updateTests(taskId, { last: last + 1, tests: [{ n: last + 1, ...started }, ...tests].slice(0, keptTests) });
}

/** Remove the tests that are listed. Their runs stay in the Runs screens. */
export const clearTests = (taskId: string) => {
  updateTests(taskId, { tests: [], cleared: testsOf(taskId).cleared + 1 });
};

/** What a panel says of its last start goes with it, and so does one that was not sent yet. */
export function leavePanel(taskId: string) {
  testsOf(taskId).starting?.abort();
  updateTests(taskId, { refusal: undefined, refused: undefined });
}
