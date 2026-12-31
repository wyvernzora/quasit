import { Worker } from "node:worker_threads";

import { codes, QuasitError } from "@quasit/core";

import type { CheckJob } from "../../check/job.js";
import type { CheckResult } from "../../check/result.js";
import type { PreparationLimits } from "../limits.js";
import {
  type PreparationAnswer,
  type PreparationOutcome,
  type PreparationRequest,
  unavailable,
  type UnavailableReason,
} from "../outcome.js";
import { prepareTask, type TaskFormats } from "../task.js";

interface PreparationItem {
  readonly kind: "prepare";
  readonly request: PreparationRequest;
  readonly limits: PreparationLimits;
}

interface CheckItem {
  readonly kind: "check";
  readonly job: CheckJob;
  readonly limits: PreparationLimits;
}

/** What this process is sent, one at a time. */
export type ProcessItem = PreparationItem | CheckItem;

export type SelectionCheck = (job: CheckJob, limits: PreparationLimits) => Promise<CheckResult>;

function outcomeOf({ request, limits }: PreparationItem, formats: TaskFormats): PreparationOutcome {
  try {
    return prepareTask(request, formats, limits);
  } catch {
    // The error stays here, since it can quote the task.
    return unavailable("failed");
  }
}

/** How the thread that compiles was stopped. */
const stops: Readonly<Record<string, UnavailableReason>> = {
  [codes.timeout]: "timeout",
  [codes.limit]: "out_of_memory",
};

async function resultOf({ job, limits }: CheckItem, check: SelectionCheck): Promise<CheckResult> {
  try {
    return await check(job, limits);
  } catch (error) {
    const stop = error instanceof QuasitError ? stops[error.code] : undefined;
    return { state: "unavailable", attemptId: job.subject.attemptId, reason: stop ?? "failed" };
  }
}

async function answerTo(
  item: ProcessItem,
  formats: TaskFormats,
  check: SelectionCheck,
): Promise<PreparationAnswer | CheckResult> {
  return item.kind === "check"
    ? resultOf(item, check)
    : { versionId: item.request.versionId, outcome: outcomeOf(item, formats) };
}

/** Do what this process is sent, one thing after the other. Runs only in a process of `TaskPreparer`. */
export function serveJobs(formats: TaskFormats, check: SelectionCheck) {
  // The closed channel ends an idle process alone, since a compiler that runs does not come to notice it.
  new Worker(new URL("./orphan.js", import.meta.url), { workerData: Number(process.argv[2]) }).unref();
  process.on("message", (item: ProcessItem) => {
    void answerTo(item, formats, check).then(answer => process.send?.(answer));
  });
}
