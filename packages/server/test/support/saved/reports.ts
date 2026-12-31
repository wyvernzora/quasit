import { checkSelection } from "../../../src/saved/check/content/check.js";
import { resultIn } from "../../../src/saved/check/answer.js";
import type { CheckJob } from "../../../src/saved/check/job.js";
import { type CheckReport, type CheckResult, taskVerdict } from "../../../src/saved/check/result.js";
import { preparationLimits } from "../../../src/saved/prepare/limits.js";

import { type GivenSelection, selection } from "./selections.js";

/** What a server would take from the result, which is no answer unless it covers the scope. */
export function reportOf(result: CheckResult | undefined): CheckReport {
  if (result?.state !== "checked") {
    throw new Error("Not checked: " + JSON.stringify(result));
  }
  return result.report;
}

export const checkJob = async (job: CheckJob) =>
  resultIn(await checkSelection(job, { ...preparationLimits, timeoutMs: 25_000 }), job.subject);

export const check = async (given: GivenSelection) => reportOf(await checkJob(selection(given)));

/** The verdict on each task, and the codes of what stands against it. */
export const verdicts = ({ tasks }: CheckReport) =>
  Object.fromEntries(
    tasks.map(task => [task.taskId, [taskVerdict(task), ...task.findings.map(({ code }) => code)].join(" ")]),
  );
