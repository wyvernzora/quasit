import type { Settings, SettingsProblem as Problem, Workflow } from "@quasit/api";

export type { Problem, Settings, Workflow };

/** Whether a trigger is a schedule. One that polls a task called `schedule` has an interval, which no schedule has. */
export const isSchedule = ({ source, every }: Workflow["trigger"]) => source === "schedule" && every === undefined;

const workflowsPath = "/settings/workflows/";

/** The first problem of the workflow at `index` of the document, if the server lists one. */
export const workflowProblem = (problems: readonly Problem[], index: number) =>
  problems.find(problem => problem.path.startsWith(workflowsPath + String(index) + "/"));

/** How a row reads: switched on and running, switched off, or switched on and broken, which runs nothing. */
export function rowStatus(workflow: Workflow, problem: Problem | undefined) {
  if (!workflow.enabled) {
    return "off";
  }
  return problem ? "broken" : "on";
}
