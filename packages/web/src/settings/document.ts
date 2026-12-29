import type { SettingsProblem as Problem, Workflow } from "@quasit/api";

export type { Problem, Workflow };

/** The settings document: the workflows, and connections and server settings this page only sends back. */
export interface Settings {
  readonly workflows: readonly Workflow[];
  readonly [key: string]: unknown;
}

/** What `GET /settings` and a stored `PUT /settings` answer. */
export interface SettingsAnswer {
  readonly version: number;
  readonly settings: Settings;
  readonly problems: readonly Problem[];
}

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
 * workflow's `enabled` changed. Every other field, the fields this page does not know included, is sent back as read,
 * in its order.
 */
export function switchBody({ version, settings }: SettingsAnswer, id: string, enabled: boolean) {
  const workflows = settings.workflows.map(workflow => (workflow.id === id ? { ...workflow, enabled } : workflow));
  return { version, settings: { ...settings, workflows } };
}
