import { createStore } from "../../saved/store.js";

import type { RunSource } from "./recorded.js";
import { clearTests, leavePanel } from "./store.js";

/** The run or the case that a task's test panel was opened from. */
export interface TestSource {
  readonly run: RunSource;
  /** What the Input select shows. */
  readonly choice: "source" | "typed";
  /** Whether its input is still to be taken into the panel, which then takes the focus. */
  readonly isNew: boolean;
}

/** By the ID of the task, and only while the page is loaded. */
const { store, set } = createStore<ReadonlyMap<string, TestSource>>(new Map());

const change = (taskId: string, source: TestSource) => {
  set(new Map(store.snapshot()).set(taskId, source));
};

/** Open the panel of a task with a run or a case, in place of what it held and of the results of the tests before. */
export function openFrom(taskId: string, run: RunSource) {
  leavePanel(taskId);
  clearTests(taskId);
  change(taskId, { run, choice: "source", isNew: true });
}

/** Say that the input is typed, which leaves the panel as it is, or that it was taken. */
export function settleSource(taskId: string, settled: Partial<Pick<TestSource, "choice" | "isNew">>) {
  const source = store.snapshot().get(taskId);
  if (source) {
    change(taskId, { ...source, ...settled });
  }
}

export const useSource = (taskId: string) => store.useSnapshot().get(taskId);

/** The toast when a panel is opened from a run or a case. */
export const openedText = ({ name, isPinned = false }: RunSource) =>
  "Test opened with the input of " +
  name +
  ". Nothing has run. " +
  (isPinned ? "Its answers are pinned." : "Recorded answers are offered as pins.");
