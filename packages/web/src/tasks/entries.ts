import type { SavedTask } from "@quasit/api/internal";

import { callersOf } from "../saved/links.js";
import type { Members, NamedTask } from "../saved/members.js";
import type { LiveSettings } from "../saved/settings.js";
import type { LiveAutomation } from "../automations/live/entries.js";

import { byName } from "./sets.js";

const kinds: Readonly<Record<SavedTask["driver"], string>> = { typescript: "TypeScript", inference: "Prompt" };

/** A task's kind in words. */
export const kindText = (driver: SavedTask["driver"]) => kinds[driver];

/** What a task that another may call is, by its driver. */
export const calledText = ({ driver }: Pick<SavedTask, "driver">) => (driver === "inference" ? "Prompt task" : "Task");

/** Which tasks the list shows: all, those an automation starts, those another task calls, or those neither does. */
export type Usage = "all" | "started" | "called" | "unused";

/** What a task is used by: what of the live settings, and what other tasks of the draft. */
export interface TaskRow {
  readonly task: NamedTask;
  readonly starters: readonly LiveAutomation[];
  readonly pollers: readonly LiveAutomation[];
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
  const { automations = [], server } = settings ?? {};
  const starters = automations.filter(automation => automation.taskId === taskId);
  const pollers = automations.filter(({ producer }) => producer.kind === "poll" && producer.taskId === taskId);
  return {
    ...{ task, starters, pollers },
    started: automations
      .filter(automation => starters.includes(automation) || pollers.includes(automation))
      .map(automation => automation.name + (pollers.includes(automation) ? " (polls)" : "")),
    told: server?.failureTaskId === taskId,
    callers: inOrder(callersOf(tasks, taskId)).filter(caller => caller.taskId !== taskId),
  };
}

/** One row per task, by name. */
export const taskRows = (tasks: Members["tasks"], settings: LiveSettings | undefined): readonly TaskRow[] =>
  inOrder(tasks.values()).map(task => taskRow(task, tasks, settings));

/** Who starts a task in words: the automations, else "Told about failures" for the failure task, else a dash. */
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
