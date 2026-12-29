import type { ListedTaskToolsItem } from "@quasit/api";

import { calledText, type Starter, type TaskEntry, type TaskRow } from "../tasks/entries.js";
import { triggerWords, wordsText } from "../workflows/words.js";

/** How the overview describes a binding: what it is, and the task's page when its target is a task. */
export interface BindingText {
  readonly target: string;
  /** The alias the task calls it by, when that is not the target's last segment. */
  readonly alias?: string;
  /** "Task", "Prompt task", "Does not load" for a task that does not, or "Tool" with the target's namespace. */
  readonly kind: string;
  /** The name of the task it calls, when the target is one. */
  readonly task?: string;
  /** The pinned property names in words, when the binding pins any. */
  readonly pinned?: string;
}

/** A binding in words, its target looked up among the tasks: a task by its kind, anything else as a namespace's tool. */
export function bindingText({ alias, target, pinned }: ListedTaskToolsItem, tasks: readonly TaskEntry[]): BindingText {
  const task = tasks.find(entry => entry.name === target);
  const namespace = target.includes("/") ? target.slice(0, target.indexOf("/")) : undefined;
  const kind = task ? calledText(task) : "Tool" + (namespace === undefined ? "" : ", " + namespace);
  return {
    target,
    ...(alias === target.slice(target.lastIndexOf("/") + 1) ? {} : { alias }),
    kind,
    ...(task === undefined ? {} : { task: task.name }),
    ...(pinned === undefined || pinned.length === 0 ? {} : { pinned: "Pinned: " + pinned.join(", ") }),
  };
}

/** How many boxes a group shows before it offers to show the rest. */
export const boxLimit = 8;

/** The boxes a group shows: all when asked for or when they fit, else the first eight and how many more there are. */
export function cut<T>(items: readonly T[], all: boolean) {
  if (all || items.length <= boxLimit) {
    return { shown: items, hidden: 0 };
  }
  return { shown: items.slice(0, boxLimit), hidden: items.length - boxLimit };
}

const states: Readonly<Record<Starter["status"], string>> = { on: "", off: "Off, ", broken: "Broken, " };

/**
 * How the overview describes a workflow that starts the task: its trigger in the workflows list's words, after its
 * state when it starts nothing.
 */
export const starterText = ({ workflow, status }: Starter) =>
  states[status] + wordsText(triggerWords(workflow.trigger));

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A workflow's fixed input in brief: its first two fields, an object among them as `{…}`, and `…` for the rest. */
export function inputText(input: Readonly<Record<string, unknown>> | undefined) {
  if (input === undefined) {
    return "";
  }
  const fields = Object.entries(input);
  if (fields.length === 0) {
    return "{}";
  }
  const shown = fields
    .slice(0, 2)
    .map(([key, value]) => key + ": " + (isObject(value) ? "{…}" : JSON.stringify(value)));
  return shown.join(", ") + (fields.length > 2 ? ", …" : "");
}

/** What starts a task on its overview: a workflow that starts it or polls it, the failure settings, or a caller. */
export type Start =
  { readonly workflow: Starter } | { readonly poller: Starter } | { readonly told: true } | { readonly caller: string };

/**
 * What starts a task, from the facts of its row in the list, so the page and the list agree: a workflow that starts
 * the task and polls it too is one that polls it, drawn once, as the list marks it "(polls)".
 */
export const starts = (row: TaskRow): Start[] => [
  ...row.starters
    .filter(starter => !row.pollers.some(poller => poller.workflow.id === starter.workflow.id))
    .map(workflow => ({ workflow })),
  ...row.pollers.map(poller => ({ poller })),
  ...(row.told ? [{ told: true as const }] : []),
  ...row.callers.map(caller => ({ caller })),
];
