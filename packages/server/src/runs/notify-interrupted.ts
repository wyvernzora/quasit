import type { RunSummary } from "@quasit/core";

import type { Notifier } from "./failure-notifier.js";

/** Notify each run start-up marked as interrupted, with the workflow that started it. A test run is not reported. */
export function notifyInterrupted(notifier: Notifier, interrupted: readonly RunSummary[]) {
  for (const { task, runId, test, workflow: by } of interrupted) {
    const named = by && { workflow: by.id, name: by.name };
    if (!test) {
      notifier.send({ event: "run interrupted", task, runId, ...named });
    }
  }
}
