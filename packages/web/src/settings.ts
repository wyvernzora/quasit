/** A workflow's trigger, as the settings document holds it: a source, and an interval for a task source. */
export interface Trigger {
  readonly source: string;
  readonly every?: number;
  readonly with?: Readonly<Record<string, unknown>>;
  readonly overlap?: boolean;
}

/** A workflow of the settings document. Any other field the server keeps is carried along untouched. */
export interface Workflow {
  readonly id: string;
  readonly name: string;
  readonly task: string;
  readonly trigger: Trigger;
  readonly input?: Readonly<Record<string, unknown>>;
  readonly enabled: boolean;
  /** The folder people file it under, its parts joined by `/`; a workflow without one is unsorted. */
  readonly folder?: string;
}

/** The settings document: the workflows, and connections and server settings this page only sends back. */
export interface Settings {
  readonly workflows: readonly Workflow[];
  readonly [key: string]: unknown;
}

/** Something the server holds and cannot run, at a JSON path of the request it was given. */
export interface Problem {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

/** What `GET /settings` and a stored `PUT /settings` answer. */
export interface SettingsAnswer {
  readonly version: number;
  readonly settings: Settings;
  readonly problems: readonly Problem[];
}

/** A trigger in words: a schedule as its cron expression and zone, a task source as what it polls and how often. */
export function triggerText({ source, every, with: settings }: Trigger) {
  if (source === "schedule") {
    const { cron, timezone } = settings ?? {};
    const expression = typeof cron === "string" && cron !== "" ? cron : "schedule";
    return typeof timezone === "string" ? expression + " (" + timezone + ")" : expression;
  }
  return "polls " + source + (every === undefined ? "" : " every " + String(every) + " s");
}

const workflowsPath = "/settings/workflows/";

/** The first problem of the workflow at `index` of the document, if the server lists one. */
export const workflowProblem = (problems: readonly Problem[], index: number) =>
  problems.find(problem => problem.path.startsWith(workflowsPath + String(index) + "/"));

/** The problems that are no workflow's: a broken connection or server setting. */
export const otherProblems = (problems: readonly Problem[]) =>
  problems.filter(problem => !problem.path.startsWith(workflowsPath));

/** How a row reads: switched on and running, switched off, or switched on and broken, which runs nothing. */
export function rowStatus(workflow: Workflow, problem: Problem | undefined) {
  if (!workflow.enabled) return "off";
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
