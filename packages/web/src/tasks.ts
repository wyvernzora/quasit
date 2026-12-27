import { type Problem, rowStatus, type Workflow, workflowProblem } from "./settings.js";

/** A binding of a task's manifest: the alias the task calls, its target, and the input properties its `with` pins. */
export interface Binding {
  readonly alias: string;
  readonly target: string;
  readonly pinned?: readonly string[];
}

/** A task as `GET /tasks` describes it. `path` is absent for a task whose files a checkout does not own. */
export interface TaskEntry {
  readonly name: string;
  readonly driver: string;
  readonly description: string;
  readonly path?: string;
  readonly tools: readonly Binding[];
}

/** What `GET /tasks` answers. */
export interface TasksAnswer {
  readonly tasks: readonly TaskEntry[];
  readonly commit?: string;
}

const kinds: Readonly<Record<string, string>> = { typescript: "TypeScript", inference: "Prompt" };

/** A task's kind in words: its driver's, or the driver's own name for one the page does not know. */
export const kindText = (driver: string) => kinds[driver] ?? driver;

/** A workflow that starts a task, and whether it is on, off or switched on and broken. */
export interface Starter {
  readonly workflow: Workflow;
  readonly status: "on" | "off" | "broken";
}

/** The workflows whose task is `name`, in the document's order, each with its state. */
export function startedBy(workflows: readonly Workflow[], problems: readonly Problem[], name: string): Starter[] {
  return workflows.flatMap((workflow, index) =>
    workflow.task === name ? [{ workflow, status: rowStatus(workflow, workflowProblem(problems, index)) }] : [],
  );
}

/** The other tasks that bind `name`, by name, in the list's order. */
export const calledBy = (tasks: readonly TaskEntry[], name: string) =>
  tasks.filter(task => task.name !== name && task.tools.some(tool => tool.target === name)).map(task => task.name);

/** Which tasks the list shows: all, those a workflow starts, those another task calls, or those neither does. */
export type Usage = "all" | "started" | "called" | "unused";

/** A task of the list with who starts it and who calls it. */
export interface TaskRow {
  readonly task: TaskEntry;
  readonly starters: readonly Starter[];
  readonly callers: readonly string[];
}

/** One row per task, with its starters and its callers. */
export function taskRows(tasks: readonly TaskEntry[], workflows: readonly Workflow[], problems: readonly Problem[]) {
  return tasks.map(task => ({
    task,
    starters: startedBy(workflows, problems, task.name),
    callers: calledBy(tasks, task.name),
  }));
}

/** Whether a row passes the filters: its name holds the text, ignoring case, and it is used as asked. */
export function shows(row: TaskRow, text: string, usage: Usage) {
  if (!row.task.name.toLowerCase().includes(text.trim().toLowerCase())) return false;
  const started = row.starters.length > 0;
  const called = row.callers.length > 0;
  if (usage === "started") return started;
  if (usage === "called") return called;
  if (usage === "unused") return !started && !called;
  return true;
}
