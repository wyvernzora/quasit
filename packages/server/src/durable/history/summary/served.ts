import type { RunSummary } from "@quasit/core";

import type { FilteredRun } from "../../../runs/filter.js";

import type { ClassifiedStatus } from "./classification.js";
import type { ClassifiedRun } from "./run.js";

/** Coarser, so a count by these statuses is not one by the run's own. */
const servedStatuses: Record<ClassifiedStatus, RunSummary["status"]> = {
  queued: "running",
  running: "running",
  stopping: "running",
  blocked: "running",
  succeeded: "succeeded",
  skipped: "succeeded",
  failed: "failed",
  cancelled: "cancelled",
  interrupted: "interrupted",
};

/**
 * The run as the filter and the statistics of served runs read it. A skipped run has no end there, since the time it
 * took is not that of a task.
 */
export function servedSummary(run: ClassifiedRun): FilteredRun {
  const { id, task = "", taskId, automation, origin, test, createdAt, completedAt, status } = run;
  return {
    runId: id,
    task,
    ...(taskId !== undefined && { taskId }),
    startedAt: createdAt,
    status: servedStatuses[status],
    ...(automation && { workflow: automation }),
    ...(origin && { origin }),
    ...(test && { test }),
    ...(completedAt !== undefined && status !== "skipped" && { endedAt: completedAt }),
  };
}
