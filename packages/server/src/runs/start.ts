import type { RunHandle, TaskSnapshot, TestPlan } from "@quasit/core";

import { code } from "../triggers/poll.js";

import type { RunRoutes } from "./route.js";

/** Whether the tasks, when they could be read, lack `task`. */
export function unknownTask(snapshot: TaskSnapshot | undefined, task: string) {
  return snapshot !== undefined && !snapshot.tasks.has(task);
}

/** A normal run is started with its origin alone. A test run with an overlay reads only the overlaid tasks. */
export function startOptions(test: TestPlan | undefined, overlayLoad: { snapshot: TaskSnapshot } | undefined) {
  const read = overlayLoad && { tasks: { snapshot: () => Promise.resolve(overlayLoad.snapshot) } };
  return { origin: "request" as const, ...(test && { test, ...read }) };
}

export interface StartedRun {
  readonly handle: RunHandle;
  readonly runId: string;
  readonly task: string;
  readonly test: TestPlan | undefined;
}

/** Log the run's start and, without waiting for it, its outcome, which shutdown waits for. */
export function announceRun(
  { handle, runId, task, test }: StartedRun,
  routes: Pick<RunRoutes, "log" | "notifier" | "track">,
) {
  const { log, notifier, track } = routes;
  log({ level: "info", msg: "run started", runId, task, ...(test && { test: true }) });
  // A failed test run notifies nobody.
  if (!test) {
    notifier.watch(task, handle);
  }
  const finished = handle.result.then(() => "succeeded", code);
  track(
    finished.then(outcome => {
      const level = outcome === "succeeded" ? "info" : "error";
      log({ level, msg: "run finished", runId, task, outcome, ...(test && { test: true }) });
    }),
  );
}
