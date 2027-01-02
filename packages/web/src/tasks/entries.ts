import type { ListedTask, WorkspaceTasks } from "@quasit/api";

import { callersOf } from "../saved/links.js";
import type { Members, NamedTask } from "../saved/members.js";
import type { LiveSettings } from "../saved/settings.js";
import type { LiveWorkflow } from "../workflows/live/entries.js";

import { byName } from "./sets.js";

/** A task that does not load, described by why and without a driver. */
interface UnloadedTask extends Pick<ListedTask, "name" | "description" | "tools"> {
  readonly path: string;
  readonly driver?: never;
  readonly unlisted?: never;
}

/** A task as `GET /tasks` lists it, or one that does not load. */
export type TaskEntry = ListedTask | UnloadedTask;

/** What `GET /tasks` answers: the tasks that load, and the directories whose task does not, each with why. */
export type TasksAnswer = WorkspaceTasks;

const kinds: Readonly<Record<string, string>> = { typescript: "TypeScript", inference: "Prompt" };

/** A task's kind in words: its driver's, the driver's own name for one the page does not know, or a dash without one. */
export const kindText = (driver = "—") => kinds[driver] ?? driver;

/** Whether an entry is of a task that does not load, of which only the files are known. */
export const isUnloaded = ({ driver }: Pick<TaskEntry, "driver">) => driver === undefined;

/** What a task that another may call is, by its driver, or that it does not load, when its kind is not known. */
export function calledText(task: Pick<TaskEntry, "driver">) {
  if (isUnloaded(task)) {
    return "Does not load";
  }
  return task.driver === "inference" ? "Prompt task" : "Task";
}

/** Which tasks the list shows: all, those a workflow starts, those another task calls, or those neither does. */
export type Usage = "all" | "started" | "called" | "unused";

/** What a task is used by: what of the live settings, and what other tasks of the draft. */
export interface TaskRow {
  readonly task: NamedTask;
  readonly starters: readonly LiveWorkflow[];
  readonly pollers: readonly LiveWorkflow[];
  /** The names of both in their order, with what those do that poll it. */
  readonly started: readonly string[];
  /** Whether it is told about failures. */
  readonly told: boolean;
  /** The other tasks that call it, by name. */
  readonly callers: readonly NamedTask[];
}

const inOrder = (tasks: Iterable<NamedTask>) => [...tasks].sort((one, other) => byName(one.name, other.name));

/** The row of a task among those of the draft. */
export function taskRow(task: NamedTask, tasks: Members["tasks"], settings: LiveSettings | undefined): TaskRow {
  const { taskId } = task;
  const { workflows = [], server } = settings ?? {};
  const starters = workflows.filter(workflow => workflow.taskId === taskId);
  const pollers = workflows.filter(({ producer }) => producer.kind === "poll" && producer.taskId === taskId);
  return {
    ...{ task, starters, pollers },
    started: workflows
      .filter(workflow => starters.includes(workflow) || pollers.includes(workflow))
      .map(workflow => workflow.name + (pollers.includes(workflow) ? " (polls)" : "")),
    told: server?.failureTaskId === taskId,
    callers: inOrder(callersOf(tasks, taskId)).filter(caller => caller.taskId !== taskId),
  };
}

/** One row per task, by name. */
export const taskRows = (tasks: Members["tasks"], settings: LiveSettings | undefined): readonly TaskRow[] =>
  inOrder(tasks.values()).map(task => taskRow(task, tasks, settings));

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
