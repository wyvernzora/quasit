import { type Problem, rowStatus, type Settings, type Workflow, workflowProblem } from "../settings/document.js";

import { markedDirectory } from "./directory.js";
import type { Unlisted } from "./unlisted.js";

/** A binding of a task's manifest: the alias the task calls, its target, and the input properties its `with` pins. */
export interface Binding {
  readonly alias: string;
  readonly target: string;
  readonly pinned?: readonly string[];
}

/**
 * A task as `GET /tasks` describes it: its directory as `path`, or for a task whose files it lists none, why not. A
 * directory whose task does not load is one too, by its marked name, described by the server's message and without a
 * driver.
 */
export type TaskEntry = {
  readonly name: string;
  readonly driver?: string;
  readonly description: string;
  readonly tools: readonly Binding[];
} & ({ readonly path: string; readonly unlisted?: never } | { readonly unlisted: Unlisted; readonly path?: never });

/** What `GET /tasks` answers: the tasks that load, and the directories whose task does not, each with why. */
export interface TasksAnswer {
  readonly tasks: readonly TaskEntry[];
  readonly unloaded: readonly { readonly path: string; readonly message: string }[];
  readonly commit?: string;
}

const kinds: Readonly<Record<string, string>> = { typescript: "TypeScript", inference: "Prompt" };

/** A task's kind in words: its driver's, the driver's own name for one the page does not know, or a dash without one. */
export const kindText = (driver = "—") => kinds[driver] ?? driver;

/** Whether an entry is a directory whose task does not load, which has files and nothing else. */
export const isUnloaded = ({ driver }: Pick<TaskEntry, "driver">) => driver === undefined;

/** A workflow that starts a task, and whether it is on, off or switched on and broken. */
export interface Starter {
  readonly workflow: Workflow;
  readonly status: "on" | "off" | "broken";
}

/** Whether a workflow's trigger polls the task `name`. A schedule's source is the built-in `schedule`, not a task. */
const polls = ({ trigger }: Workflow, name: string) => trigger.source !== "schedule" && trigger.source === name;

/** The workflows `match` picks, in the document's order, each with its state. */
function picked(workflows: readonly Workflow[], problems: readonly Problem[], match: (workflow: Workflow) => boolean) {
  return workflows.flatMap((workflow, index): Starter[] =>
    match(workflow) ? [{ workflow, status: rowStatus(workflow, workflowProblem(problems, index)) }] : [],
  );
}

/** The workflows whose task is `name`, in the document's order, each with its state. */
export const startedBy = (workflows: readonly Workflow[], problems: readonly Problem[], name: string) =>
  picked(workflows, problems, workflow => workflow.task === name);

/** The workflows whose trigger polls the task `name`, in the document's order, each with its state. */
export const polledBy = (workflows: readonly Workflow[], problems: readonly Problem[], name: string) =>
  picked(workflows, problems, workflow => polls(workflow, name));

/** The other tasks that bind `name`, by name, in the list's order. */
export const calledBy = (tasks: readonly TaskEntry[], name: string) =>
  tasks.filter(task => task.name !== name && task.tools.some(tool => tool.target === name)).map(task => task.name);

/** Which tasks the list shows: all, those a workflow starts, those another task calls, or those neither does. */
export type Usage = "all" | "started" | "called" | "unused";

/** The task the settings document names to report failures, from its server settings. */
export function failureTask(settings: Settings | undefined) {
  const server = settings?.server;
  const task =
    typeof server === "object" && server !== null ? (server as Record<string, unknown>).onFailure : undefined;
  return typeof task === "string" ? task : undefined;
}

/** The workflows that start a task or poll it, by name in the document's order, one that polls it marked so. */
export const startedNames = (workflows: readonly Workflow[], name: string) =>
  workflows
    .filter(workflow => workflow.task === name || polls(workflow, name))
    .map(workflow => workflow.name + (polls(workflow, name) ? " (polls)" : ""));

/**
 * A task of the list with the workflows that start it, those that poll it, those that start or poll it by name,
 * whether it is told about failures, and who calls it.
 */
export interface TaskRow {
  readonly task: TaskEntry;
  readonly starters: readonly Starter[];
  readonly pollers: readonly Starter[];
  readonly started: readonly string[];
  readonly told: boolean;
  readonly callers: readonly string[];
}

/** One row per task, with its starters, its pollers and its callers. */
export function taskRows(tasks: readonly TaskEntry[], settings: Settings | undefined, problems: readonly Problem[]) {
  const workflows = settings?.workflows ?? [];
  return tasks.map(task => ({
    task,
    starters: startedBy(workflows, problems, task.name),
    pollers: polledBy(workflows, problems, task.name),
    started: startedNames(workflows, task.name),
    told: task.name === failureTask(settings),
    callers: calledBy(tasks, task.name),
  }));
}

/** The directory an address without a task of its name means: the one marked, else of the task last shown or Published's. */
const directoryInView = (name: string, last: TaskEntry | undefined, published: TasksAnswer | undefined) =>
  markedDirectory(name) ??
  (last?.name === name ? last : undefined)?.path ??
  published?.tasks.find(task => task.name === name)?.path;

/** The row the address `name` leads to: of the task so named, else of what is in the directory it means. */
export function rowInView(rows: readonly TaskRow[], name: string, last?: TaskEntry, published?: TasksAnswer) {
  const directory = directoryInView(name, last, published);
  return (
    rows.find(({ task }) => task.name === name) ??
    (directory === undefined ? undefined : rows.find(({ task }) => task.path === directory))
  );
}

/** Who starts a task in words: the workflows, else "Told about failures" for the failure task, else a dash. */
export const startedText = (row: TaskRow) => row.started.join(", ") || (row.told ? "Told about failures" : "—");

/** Whether a row is used as the filter asks. The failure task is in use, though nothing starts or calls it. */
export function shows(row: TaskRow, usage: Usage) {
  const started = row.started.length > 0;
  const called = row.callers.length > 0;
  if (usage === "started") {
    return started;
  }
  if (usage === "called") {
    return called;
  }
  if (usage === "unused") {
    return !started && !called && !row.told;
  }
  return true;
}
