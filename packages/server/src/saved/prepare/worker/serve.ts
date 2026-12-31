import { Worker } from "node:worker_threads";

import type { PreparationLimits } from "../limits.js";
import { type PreparationAnswer, type PreparationOutcome, type PreparationRequest, unavailable } from "../outcome.js";
import { prepareTask, type TaskFormats } from "../task.js";

/** What this process is sent, one at a time. */
export interface PreparationItem {
  readonly request: PreparationRequest;
  readonly limits: PreparationLimits;
}

function outcomeOf({ request, limits }: PreparationItem, formats: TaskFormats): PreparationOutcome {
  try {
    return prepareTask(request, formats, limits);
  } catch {
    // The error stays here, since it can quote the task.
    return unavailable("failed");
  }
}

/** Answer the requests that this process is sent, one after the other. Runs only in a process of `TaskPreparer`. */
export function servePreparations(formats: TaskFormats) {
  // The closed channel ends an idle process alone, since a compiler that runs does not come to notice it.
  new Worker(new URL("./orphan.js", import.meta.url), { workerData: Number(process.argv[2]) }).unref();
  process.on("message", (item: PreparationItem) => {
    const answer: PreparationAnswer = { versionId: item.request.versionId, outcome: outcomeOf(item, formats) };
    process.send?.(answer);
  });
}
