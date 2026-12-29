import type { Settings, SettingsProblem as Problem, StoredSettings, Workflow, WriteSettingsBody } from "@quasit/api";

export type { Problem, Settings, Workflow };

/** What `GET /settings` and a stored `PUT /settings` answer. */
export type SettingsAnswer = StoredSettings;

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

/**
 * The body of `PUT /settings` that switches one workflow: the version read and the document read, with only that
 * workflow's `enabled` changed. Every other field is sent back as read, in its order.
 */
export function switchBody({ version, settings }: SettingsAnswer, id: string, enabled: boolean): WriteSettingsBody {
  const workflows = settings.workflows.map(workflow => (workflow.id === id ? { ...workflow, enabled } : workflow));
  return { version, settings: { ...settings, workflows } };
}
